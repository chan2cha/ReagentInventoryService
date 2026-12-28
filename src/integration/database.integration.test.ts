import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@prisma/client";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { cancelPendingOrder } from "../services/order-service";
import { changeShortage } from "../services/shortage-service";
import { createOrderValue } from "../services/order-create-service";
import { processShipment, reverseShipment, updateShipmentMemo } from "../services/shipment-service";
import { addDateOnlyDays, koreaDateKey } from "../lib/date";
import { shipmentItemsSnapshot } from "../domain/shipment-correction";
import { adjustLotStockValue } from "../services/stock-service";
import { transferWarehouseStock } from "../services/warehouse-transfer-service";
import { cancelReplacement, completeReplacement, confirmReplacement, registerDefectReplacement, remainingExpiryQuantity, replacementCandidateWhere, updateCompletedReplacement } from "../services/replacement-service";
import {
  registerReceiving,
  updateReceivingRecord,
  voidReceivingRecord
} from "../services/receiving-service";
import {
  listLotExportRows,
  listMovementExportRows
} from "../services/export-data-service";

vi.mock("server-only", () => ({}));

const testUrl = process.env.TEST_DATABASE_URL;
const operationalUrls = [process.env.DATABASE_URL, process.env.DIRECT_URL]
  .filter((url): url is string => Boolean(url));

function target(url: string) {
  const parsed = new URL(url);
  const database = decodeURIComponent(parsed.pathname.replace(/^\//, ""));
  const directProject = parsed.hostname.match(/^db\.([^.]+)\.supabase\.co$/i)?.[1];
  const pooledProject = decodeURIComponent(parsed.username)
    .match(/^postgres\.([A-Za-z0-9_-]+)$/i)?.[1];
  const project = directProject ?? pooledProject;
  const schema = parsed.searchParams.get("schema") ?? "public";

  // A different credential or pooler port can still point at the same database.
  // Compare the data target, not the connection identity, before allowing writes.
  return project
    ? `supabase:${project}/${database}?schema=${schema}`
    : `${parsed.hostname.toLowerCase()}/${database}?schema=${schema}`;
}

if (!testUrl) throw new Error("TEST_DATABASE_URL_REQUIRED");
if (operationalUrls.some((url) => target(testUrl) === target(url))) {
  throw new Error("TEST_DATABASE_MUST_BE_ISOLATED");
}

function createTestPrismaClient() {
  return new PrismaClient({
    adapter: new PrismaPg({ connectionString: testUrl })
  });
}

const prisma = createTestPrismaClient();
const concurrentPrisma = createTestPrismaClient();
const runId = `integration-${Date.now()}`;
const shipmentNow = new Date("2030-01-15T03:00:00.000Z");
let userId: string;
let allergenId: string;
let secondaryAllergenId: string | undefined;
let correctionAllergenId: string | undefined;
let clientId: string;
const requiredWarehouseCodes = ["FINISHED_GOODS", "SAMPLE", "RETURNED"] as const;
const originalWarehouseActivity = new Map<string, boolean>();
const createdWarehouseCodes: string[] = [];

async function createOrder(quantity: number) {
  return prisma.order.create({
    data: {
      orderNo: `${runId}-${crypto.randomUUID()}`,
      clientId,
      createdBy: userId,
      items: { create: { allergenId, quantity } }
    }
  });
}

async function createLot(data: {
  allergenId: string;
  lotNo: string;
  expirationDate: Date;
  receivedDate: Date;
  initialQuantity: number;
  currentQuantity: number;
  memo?: string;
}) {
  const { currentQuantity, ...lot } = data;
  return prisma.reagentLot.create({
    data: {
      ...lot,
      warehouseStocks: {
        create: {
          warehouse: "FINISHED_GOODS",
          quantity: currentQuantity
        }
      }
    }
  });
}

function finishedGoodsTotal() {
  return prisma.warehouseStock.aggregate({
    where: {
      warehouse: "FINISHED_GOODS",
      reagentLot: { is: { allergenId } }
    },
    _sum: { quantity: true }
  });
}

async function shippableStockTotal() {
  const warehouses = await prisma.warehouse.findMany({
    where: { isActive: true },
    select: { code: true }
  });
  return prisma.warehouseStock.aggregate({
    where: {
      warehouse: { in: warehouses.map((warehouse) => warehouse.code) },
      reagentLot: { is: { allergenId } }
    },
    _sum: { quantity: true }
  });
}

async function finishedGoodsQuantity(lotId: string) {
  const stock = await prisma.warehouseStock.findUniqueOrThrow({
    where: {
      reagentLotId_warehouse: {
        reagentLotId: lotId,
        warehouse: "FINISHED_GOODS"
      }
    }
  });
  return stock.quantity;
}

describe("database transactions", () => {
  beforeAll(async () => {
    const existingWarehouses = await prisma.warehouse.findMany({
      where: { code: { in: [...requiredWarehouseCodes] } },
      select: { code: true, isActive: true }
    });
    const existingByCode = new Map(existingWarehouses.map((warehouse) => [warehouse.code, warehouse]));
    for (const code of requiredWarehouseCodes) {
      const existing = existingByCode.get(code);
      if (existing) {
        originalWarehouseActivity.set(code, existing.isActive);
        if (!existing.isActive) {
          await prisma.warehouse.update({ where: { code }, data: { isActive: true } });
        }
      } else {
        await prisma.warehouse.create({
          data: {
            id: `${runId}-warehouse-${code.toLowerCase()}`,
            code,
            name: `${runId}-${code}`,
            isActive: true
          }
        });
        createdWarehouseCodes.push(code);
      }
    }

    const user = await prisma.user.create({ data: { loginId: runId, name: "Integration Test", passwordHash: "test", role: "ADMIN" } });
    const allergen = await prisma.allergen.create({ data: { code: runId.toUpperCase(), name: "Integration Reagent" } });
    const client = await prisma.client.create({ data: { name: runId } });
    userId = user.id;
    allergenId = allergen.id;
    clientId = client.id;
  });

  afterAll(async () => {
    try {
      if (userId) {
        await prisma.auditLog.deleteMany({ where: { actorId: userId } });
        await prisma.stockMovement.deleteMany({ where: { creator: { id: userId } } });
      }
      if (clientId) {
        await prisma.replacement.deleteMany({ where: { originalShipmentItem: { shipment: { order: { clientId } } } } });
        await prisma.order.updateMany({ where: { clientId }, data: { shortageFromShipmentId: null } });
        await prisma.shipmentItem.deleteMany({ where: { shipment: { order: { clientId } } } });
        await prisma.shipment.deleteMany({ where: { order: { clientId } } });
        await prisma.orderItem.deleteMany({ where: { order: { clientId } } });
        await prisma.order.deleteMany({ where: { clientId } });
      }
      if (allergenId) {
        await prisma.receiving.deleteMany({ where: { reagentLot: { allergenId } } });
        await prisma.reagentLot.deleteMany({ where: { allergenId } });
        await prisma.allergen.deleteMany({ where: { id: allergenId } });
      }
      if (secondaryAllergenId) {
        await prisma.reagentLot.deleteMany({ where: { allergenId: secondaryAllergenId } });
        await prisma.allergen.deleteMany({ where: { id: secondaryAllergenId } });
      }
      if (correctionAllergenId) {
        await prisma.reagentLot.deleteMany({ where: { allergenId: correctionAllergenId } });
        await prisma.allergen.deleteMany({ where: { id: correctionAllergenId } });
      }
      if (clientId) {
        await prisma.client.deleteMany({ where: { id: clientId } });
      }
      if (userId) {
        await prisma.user.deleteMany({ where: { id: userId } });
      }
      if (createdWarehouseCodes.length > 0) {
        await prisma.warehouse.deleteMany({ where: { code: { in: createdWarehouseCodes } } });
      }
      for (const [code, isActive] of originalWarehouseActivity) {
        await prisma.warehouse.updateMany({ where: { code }, data: { isActive } });
      }
    } finally {
      await concurrentPrisma.$disconnect();
      await prisma.$disconnect();
    }
  });

  it("keeps repeated receipts for one LOT and corrects or cancels them atomically", async () => {
    const common = {
      actorId: userId,
      allergenId,
      lotNo: `${runId}-repeated-receiving`,
      expirationDate: new Date("2032-12-31T00:00:00.000Z"),
      warehouse: "FINISHED_GOODS",
      origin: "MANUAL" as const
    };
    const first = await prisma.$transaction((tx) => registerReceiving(tx, {
      ...common,
      quantity: 3,
      receivedDate: new Date("2029-01-01T00:00:00.000Z")
    }), { isolationLevel: "Serializable" });
    const second = await prisma.$transaction((tx) => registerReceiving(tx, {
      ...common,
      quantity: 2,
      receivedDate: new Date("2029-01-02T00:00:00.000Z")
    }), { isolationLevel: "Serializable" });

    const lot = await prisma.reagentLot.findUniqueOrThrow({
      where: { allergenId_lotNo_expirationDate: {
        allergenId,
        lotNo: common.lotNo,
        expirationDate: common.expirationDate
      } }
    });
    expect(await prisma.receiving.count({ where: { reagentLotId: lot.id } })).toBe(2);
    expect(await finishedGoodsQuantity(lot.id)).toBe(5);

    await updateReceivingRecord(prisma, {
      ...common,
      receivingId: first.id,
      lotNo: `${runId}-corrected-receiving`,
      quantity: 4,
      memo: "입고 정보 수정 메모",
      receivedDate: new Date("2029-01-01T00:00:00.000Z")
    });
    await voidReceivingRecord(prisma, {
      actorId: userId,
      receivingId: second.id,
      reason: "통합 테스트 오등록 취소"
    });

    const correctedLot = await prisma.reagentLot.findUniqueOrThrow({
      where: { allergenId_lotNo_expirationDate: {
        allergenId,
        lotNo: `${runId}-corrected-receiving`,
        expirationDate: common.expirationDate
      } }
    });
    expect(await finishedGoodsQuantity(lot.id)).toBe(0);
    expect(await finishedGoodsQuantity(correctedLot.id)).toBe(4);
    expect(await prisma.reagentLot.findUniqueOrThrow({ where: { id: lot.id }, select: { initialQuantity: true, isActive: true } }))
      .toEqual({ initialQuantity: 0, isActive: false });
    expect(await prisma.receiving.findUniqueOrThrow({ where: { id: first.id }, select: { reagentLotId: true } }))
      .toEqual({ reagentLotId: correctedLot.id });
    expect(await prisma.stockMovement.findFirstOrThrow({
      where: { refId: first.id, refType: "RECEIVING", type: "IN" },
      select: { reason: true }
    })).toEqual({ reason: "입고 정보 수정 메모" });
    expect(await prisma.stockMovement.findFirstOrThrow({
      where: { refId: first.id, refType: "RECEIVING_CORRECTION", type: "ADJUST" },
      select: { reason: true }
    })).toEqual({ reason: "입고 정보 수정 메모" });
    expect(await prisma.receiving.findUniqueOrThrow({ where: { id: second.id }, select: { status: true } }))
      .toEqual({ status: "CANCELLED" });
    expect(await prisma.stockMovement.count({
      where: { refId: { in: [first.id, second.id] } }
    })).toBe(4);
  });

  it("allocates earliest-expiring lots and blocks duplicate shipment", async () => {
    const early = await createLot({ allergenId, lotNo: `${runId}-early`, expirationDate: new Date("2031-01-01"), receivedDate: new Date("2029-01-01"), initialQuantity: 2, currentQuantity: 2 });
    const later = await createLot({ allergenId, lotNo: `${runId}-later`, expirationDate: new Date("2032-01-01"), receivedDate: new Date("2029-01-01"), initialQuantity: 5, currentQuantity: 5 });
    const order = await createOrder(5);
    const shipment = await processShipment(prisma, order.id, userId, shipmentNow);
    expect(shipment.memo).toBeNull();
    expect(await prisma.auditLog.findFirstOrThrow({ where: { action: "SHIPMENT_CREATE", entityId: shipment.id } })).toMatchObject({ description: expect.stringContaining("유통기한 빠른 순 자동 출고") });
    expect(await prisma.shipmentItem.findMany({ where: { shipmentId: shipment.id }, orderBy: { reagentLot: { expirationDate: "asc" } }, select: { reagentLotId: true, quantity: true } })).toEqual([{ reagentLotId: early.id, quantity: 2 }, { reagentLotId: later.id, quantity: 3 }]);
    await expect(processShipment(prisma, order.id, userId, shipmentNow)).rejects.toThrow("ORDER_ALREADY_SHIPPED");
  });

  it("ships a large allocation set without expiring the transaction", async () => {
    const lotPrefix = `${runId}-large-allocation-`;
    await prisma.reagentLot.createMany({
      data: Array.from({ length: 55 }, (_, index) => ({
        allergenId,
        lotNo: `${lotPrefix}${String(index + 1).padStart(2, "0")}`,
        expirationDate: new Date("2031-06-01"),
        receivedDate: new Date("2029-01-01"),
        initialQuantity: 1
      }))
    });
    const lots = await prisma.reagentLot.findMany({
      where: { lotNo: { startsWith: lotPrefix } },
      select: { id: true }
    });
    await prisma.warehouseStock.createMany({
      data: lots.map((lot) => ({
        reagentLotId: lot.id,
        warehouse: "FINISHED_GOODS",
        quantity: 1
      }))
    });
    const order = await createOrder(55);

    const shipment = await processShipment(prisma, order.id, userId, shipmentNow);

    expect(await prisma.shipmentItem.count({ where: { shipmentId: shipment.id } })).toBe(55);
    expect(await prisma.warehouseStock.count({
      where: {
        reagentLotId: { in: lots.map((lot) => lot.id) },
        quantity: 0
      }
    })).toBe(55);
  });

  it("ships and restores the selected warehouse when one LOT has stock in multiple warehouses", async () => {
    const lot = await createLot({
      allergenId,
      lotNo: `${runId}-multi-warehouse`,
      expirationDate: new Date("2031-04-01"),
      receivedDate: new Date("2029-01-01"),
      initialQuantity: 5,
      currentQuantity: 2
    });
    await prisma.warehouseStock.create({
      data: {
        reagentLotId: lot.id,
        warehouse: "SAMPLE",
        quantity: 3
      }
    });
    const order = await createOrder(3);
    const shipment = await processShipment(
      prisma,
      order.id,
      userId,
      shipmentNow,
      [{ lotId: lot.id, warehouse: "SAMPLE", quantity: 3 }]
    );

    expect(await prisma.shipmentItem.findMany({
      where: { shipmentId: shipment.id },
      select: { reagentLotId: true, warehouse: true, quantity: true }
    })).toEqual([{ reagentLotId: lot.id, warehouse: "SAMPLE", quantity: 3 }]);
    expect(await prisma.warehouseStock.findUniqueOrThrow({
      where: {
        reagentLotId_warehouse: {
          reagentLotId: lot.id,
          warehouse: "FINISHED_GOODS"
        }
      },
      select: { quantity: true }
    })).toEqual({ quantity: 2 });
    expect(await prisma.warehouseStock.findUniqueOrThrow({
      where: {
        reagentLotId_warehouse: {
          reagentLotId: lot.id,
          warehouse: "SAMPLE"
        }
      },
      select: { quantity: true }
    })).toEqual({ quantity: 0 });

    await reverseShipment(prisma, shipment.id, userId, "창고별 복구 검증");

    expect(await prisma.warehouseStock.findUniqueOrThrow({
      where: {
        reagentLotId_warehouse: {
          reagentLotId: lot.id,
          warehouse: "SAMPLE"
        }
      },
      select: { quantity: true }
    })).toEqual({ quantity: 3 });
    expect(await prisma.stockMovement.findFirstOrThrow({
      where: {
        refType: "SHIPMENT_CANCEL",
        refId: shipment.id
      },
      select: { warehouse: true }
    })).toEqual({ warehouse: "SAMPLE" });
  });

  it("exports filtered inventory and resolves outbound movement references", async () => {
    const lotNo = `${runId}-export`;
    await createLot({
        allergenId,
        lotNo,
        expirationDate: new Date("2030-03-15"),
        receivedDate: new Date("2029-06-01"),
        initialQuantity: 2,
        currentQuantity: 2,
        memo: "엑셀 통합 테스트"
    });
    const order = await createOrder(1);
    await processShipment(prisma, order.id, userId, shipmentNow);

    const inventoryRows = await listLotExportRows(prisma, {
      q: lotNo,
      status: "NORMAL",
      now: shipmentNow
    });
    const movementRows = await listMovementExportRows(prisma, { q: lotNo });

    expect(inventoryRows).toEqual([
      expect.objectContaining({
        allergenCode: runId.toUpperCase(),
        lotNo,
        currentQuantity: 1,
        status: "정상",
        memo: "엑셀 통합 테스트"
      })
    ]);
    expect(movementRows).toEqual([
      expect.objectContaining({
        type: "OUT",
        rawQuantity: 1,
        deltaQuantity: -1,
        lotNo,
        orderNo: order.orderNo,
        clientName: runId,
        actorName: "Integration Test"
      })
    ]);
  });

  it("partially ships available stock and creates a shortage reorder", async () => {
    const order = await createOrder(10000);
    const before = await shippableStockTotal();
    await expect(
      processShipment(prisma, order.id, userId, shipmentNow)
    ).rejects.toThrow("PARTIAL_SHIPMENT_MEMO_REQUIRED");
    const shipment = await processShipment(
      prisma,
      order.id,
      userId,
      shipmentNow,
      undefined,
      "재고 부족으로 가용 수량 우선 출고"
    );
    const after = await shippableStockTotal();
    const shipmentItems = await prisma.shipmentItem.findMany({ where: { shipmentId: shipment.id } });
    const shippedQuantity = shipmentItems.reduce((sum, item) => sum + item.quantity, 0);
    const shortageOrder = await prisma.order.findUniqueOrThrow({
      where: { shortageFromShipmentId: shipment.id },
      include: { items: true }
    });

    expect(shipment.fulfillmentStatus).toBe("PARTIAL");
    expect(shippedQuantity).toBeGreaterThan(0);
    expect(after._sum.quantity).toBe((before._sum.quantity ?? 0) - shippedQuantity);
    expect(shortageOrder).toMatchObject({
      clientId,
      status: "RECEIVED",
      origin: "SHORTAGE_REORDER",
      createdBy: userId
    });
    expect(shortageOrder.items).toEqual([expect.objectContaining({ allergenId, quantity: 10000 - shippedQuantity })]);
    expect(await prisma.auditLog.count({ where: { action: "ORDER_CREATE_SHORTAGE_REORDER", entityId: shortageOrder.id } })).toBe(1);

    const manager = { id: userId, role: "ORDER_MANAGER" as const };
    const edit = { id: shortageOrder.id, revision: 0, mode: "edit" as const, reason: "고객 요청", items: [{ allergenId, quantity: 2 }] };
    await expect(changeShortage(prisma, manager, { ...edit, items: [{ allergenId, quantity: 10000 }] })).rejects.toThrow("INVALID_SHORTAGE");
    await changeShortage(prisma, manager, edit);
    await expect(changeShortage(prisma, manager, edit)).rejects.toThrow("SHORTAGE_CHANGED");
    await expect(processShipment(prisma, shortageOrder.id, userId, shipmentNow, undefined, undefined, undefined, 0)).rejects.toThrow("SHORTAGE_CHANGED");
    await expect(reverseShipment(prisma, shipment.id, userId, "원출고 취소")).rejects.toThrow("SHORTAGE_ADJUSTED");
    await changeShortage(prisma, { id: userId, role: "SHIPMENT_MANAGER" }, { ...edit, mode: "cancel", revision: 1 });
    const restore = { ...edit, mode: "restore" as const, revision: 2 };
    await expect(changeShortage(prisma, manager, restore)).rejects.toThrow("FORBIDDEN");
    await changeShortage(prisma, { id: userId, role: "ADMIN" }, restore);
    expect(await prisma.order.findUniqueOrThrow({ where: { id: shortageOrder.id }, include: { items: true } }))
      .toMatchObject({ status: "RECEIVED", items: [{ quantity: 2 }] });
    expect((await shippableStockTotal())._sum.quantity).toBe(after._sum.quantity);
    await changeShortage(prisma, manager, { ...edit, revision: 3, items: [{ allergenId, quantity: 10000 - shippedQuantity }] });

    await reverseShipment(prisma, shipment.id, userId, "partial shipment reversal");
    expect((await prisma.order.findUniqueOrThrow({ where: { id: shortageOrder.id } })).status).toBe("CANCELLED");
    expect((await shippableStockTotal())._sum.quantity).toBe(before._sum.quantity);
  });

  it("blocks original shipment cancellation after its shortage reorder is shipped", async () => {
    const selectedLot = await createLot({
      allergenId,
      lotNo: `${runId}-manual-partial`,
      expirationDate: new Date("2031-06-01"),
      receivedDate: new Date("2029-01-01"),
      initialQuantity: 1,
      currentQuantity: 1
    });
    const order = await createOrder(2);
    const originalShipment = await processShipment(
      prisma,
      order.id,
      userId,
      shipmentNow,
      [{ lotId: selectedLot.id, warehouse: "FINISHED_GOODS", quantity: 1 }],
      "대체 LOT 우선 출고"
    );
    expect(originalShipment.memo).toBe("대체 LOT 우선 출고");
    expect(await prisma.auditLog.count({
      where: {
        action: "SHIPMENT_CREATE",
        entityId: originalShipment.id,
        description: { contains: "대체 LOT 우선 출고" }
      }
    })).toBe(1);
    const shortageOrder = await prisma.order.findUniqueOrThrow({
      where: { shortageFromShipmentId: originalShipment.id }
    });

    await processShipment(prisma, shortageOrder.id, userId, shipmentNow);
    const stockBeforeCancellation = await shippableStockTotal();

    await expect(
      reverseShipment(prisma, originalShipment.id, userId, "원출고 취소 시도")
    ).rejects.toThrow("SHORTAGE_REORDER_ALREADY_SHIPPED");

    expect(await prisma.shipment.findUniqueOrThrow({
      where: { id: originalShipment.id },
      select: { status: true }
    })).toEqual({ status: "SHIPPED" });
    expect((await prisma.order.findUniqueOrThrow({
      where: { id: order.id },
      select: { status: true }
    })).status).toBe("SHIPPED");
    expect((await shippableStockTotal())._sum.quantity).toBe(stockBeforeCancellation._sum.quantity);
  });

  it("restores lot quantities and order status when shipment is cancelled", async () => {
    const order = await createOrder(1);
    const before = await shippableStockTotal();
    const shipment = await processShipment(prisma, order.id, userId, shipmentNow);
    await reverseShipment(prisma, shipment.id, userId, "통합 테스트");
    expect((await shippableStockTotal())._sum.quantity).toBe(before._sum.quantity);
    expect((await prisma.order.findUniqueOrThrow({ where: { id: order.id } })).status).toBe("READY_TO_SHIP");
    expect((await prisma.shipment.findUniqueOrThrow({ where: { id: shipment.id } })).status).toBe("CANCELLED");
    expect(await prisma.auditLog.count({ where: { action: "SHIPMENT_CANCEL", entityId: shipment.id } })).toBe(1);
  });

  it("excludes expired and future-received lots while allowing a lot through its expiration day", async () => {
    const expired = await createLot({
        allergenId,
        lotNo: `${runId}-expired`,
        expirationDate: new Date("2030-01-14"),
        receivedDate: new Date("2029-01-01"),
        initialQuantity: 3,
        currentQuantity: 3
    });
    const expiresToday = await createLot({
        allergenId,
        lotNo: `${runId}-expires-today`,
        expirationDate: new Date("2030-01-15"),
        receivedDate: new Date("2029-01-01"),
        initialQuantity: 2,
        currentQuantity: 2
    });
    const futureReceived = await createLot({
        allergenId,
        lotNo: `${runId}-future-received`,
        expirationDate: new Date("2030-02-01"),
        receivedDate: new Date("2030-01-16"),
        initialQuantity: 3,
        currentQuantity: 3
    });
    const order = await createOrder(2);

    const shipment = await processShipment(prisma, order.id, userId, shipmentNow);

    expect(await prisma.shipmentItem.findMany({
      where: {
        shipmentId: shipment.id
      },
      select: {
        reagentLotId: true,
        quantity: true
      }
    })).toEqual([{ reagentLotId: expiresToday.id, quantity: 2 }]);
    expect(await finishedGoodsQuantity(expired.id)).toBe(3);
    expect(await finishedGoodsQuantity(futureReceived.id)).toBe(3);
  });

  it("serializes duplicate shipment and duplicate reversal requests", async () => {
    const order = await createOrder(1);
    const before = await shippableStockTotal();
    const shipmentResults = await Promise.allSettled([
      processShipment(prisma, order.id, userId, shipmentNow),
      processShipment(concurrentPrisma, order.id, userId, shipmentNow)
    ]);

    expect(shipmentResults.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    expect(shipmentResults.filter((result) => result.status === "rejected")).toHaveLength(1);
    expect(await prisma.shipment.count({ where: { orderId: order.id, status: "SHIPPED" } })).toBe(1);
    expect((await shippableStockTotal())._sum.quantity).toBe((before._sum.quantity ?? 0) - 1);

    const shipment = await prisma.shipment.findFirstOrThrow({
      where: {
        orderId: order.id,
        status: "SHIPPED"
      }
    });
    const reversalResults = await Promise.allSettled([
      reverseShipment(prisma, shipment.id, userId, "동시 취소 1"),
      reverseShipment(concurrentPrisma, shipment.id, userId, "동시 취소 2")
    ]);

    expect(reversalResults.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    expect(reversalResults.filter((result) => result.status === "rejected")).toHaveLength(1);
    expect((await shippableStockTotal())._sum.quantity).toBe(before._sum.quantity);
    expect(await prisma.stockMovement.count({
      where: {
        refType: "SHIPMENT_CANCEL",
        refId: shipment.id
      }
    })).toBe(1);
  });

  it("keeps order cancellation and shipment mutually exclusive under contention", async () => {
    const order = await createOrder(1);
    const before = await shippableStockTotal();
    const results = await Promise.allSettled([
      processShipment(prisma, order.id, userId, shipmentNow),
      cancelPendingOrder(concurrentPrisma, order.id, userId, "동시 주문 취소")
    ]);
    const savedOrder = await prisma.order.findUniqueOrThrow({
      where: {
        id: order.id
      }
    });
    const activeShipmentCount = await prisma.shipment.count({
      where: {
        orderId: order.id,
        status: "SHIPPED"
      }
    });
    const after = await shippableStockTotal();

    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    expect(results.filter((result) => result.status === "rejected")).toHaveLength(1);

    if (savedOrder.status === "SHIPPED") {
      expect(activeShipmentCount).toBe(1);
      expect(after._sum.quantity).toBe((before._sum.quantity ?? 0) - 1);
    } else {
      expect(savedOrder.status).toBe("CANCELLED");
      expect(activeShipmentCount).toBe(0);
      expect(after._sum.quantity).toBe(before._sum.quantity);
    }
  });

  it("uses a conditional decrement to prevent concurrent adjustments from making stock negative", async () => {
    const lot = await createLot({
        allergenId,
        lotNo: `${runId}-adjustment-race`,
        expirationDate: new Date("2030-03-01"),
        receivedDate: new Date("2029-01-01"),
        initialQuantity: 1,
        currentQuantity: 1
    });
    const input = {
      lotId: lot.id,
      quantity: -1,
      type: "ADJUST" as const,
      reason: "동시 조정 테스트",
      actorId: userId
    };
    const results = await Promise.allSettled([
      adjustLotStockValue(prisma, input),
      adjustLotStockValue(concurrentPrisma, input)
    ]);

    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    expect(results.filter((result) => result.status === "rejected")).toHaveLength(1);
    expect(await finishedGoodsQuantity(lot.id)).toBe(0);
    expect(await prisma.stockMovement.count({
      where: {
        refType: "STOCK_ADJUSTMENT",
        refId: lot.id
      }
    })).toBe(1);
  });

  it("rejects duplicate reagent lots", async () => {
    const data = { allergenId, lotNo: runId, expirationDate: new Date("2030-01-01"), receivedDate: new Date("2029-01-01"), initialQuantity: 10, currentQuantity: 10 };
    await createLot(data);
    const duplicateLot = {
      allergenId: data.allergenId,
      lotNo: data.lotNo,
      expirationDate: data.expirationDate,
      receivedDate: data.receivedDate,
      initialQuantity: data.initialQuantity
    };
    await expect(prisma.reagentLot.create({ data: duplicateLot })).rejects.toMatchObject({ code: "P2002" });
  });

  it("rejects an order that references an inactive reagent", async () => {
    await prisma.allergen.update({
      where: { id: allergenId },
      data: { isActive: false }
    });

    try {
      const orderCountBefore = await prisma.order.count({ where: { clientId } });
      const orderAuditCountBefore = await prisma.auditLog.count({
        where: { actorId: userId, action: "ORDER_CREATE" }
      });

      await expect(createOrderValue(prisma, {
        clientId,
        memo: "inactive reagent order",
        items: [{ allergenId, quantity: 1 }],
        actorId: userId,
        now: new Date("2099-12-30T03:00:00.000Z")
      })).rejects.toThrow("ALLERGEN_NOT_FOUND");

      expect(await prisma.order.count({ where: { clientId } })).toBe(orderCountBefore);
      expect(await prisma.auditLog.count({
        where: { actorId: userId, action: "ORDER_CREATE" }
      })).toBe(orderAuditCountBefore);
    } finally {
      await prisma.allergen.update({
        where: { id: allergenId },
        data: { isActive: true }
      });
    }
  });

  it("moves a partial LOT quantity between warehouses without changing the total", async () => {
    const lot = await createLot({
      allergenId,
      lotNo: `${runId}-warehouse-transfer`,
      expirationDate: new Date("2031-06-01"),
      receivedDate: new Date("2029-01-01"),
      initialQuantity: 12,
      currentQuantity: 10
    });
    await prisma.warehouseStock.create({
      data: {
        reagentLotId: lot.id,
        warehouse: "RETURNED",
        quantity: 2
      }
    });

    const totalBefore = (await prisma.warehouseStock.aggregate({
      where: { reagentLotId: lot.id },
      _sum: { quantity: true }
    }))._sum.quantity;

    await transferWarehouseStock(prisma, {
      lotId: lot.id,
      sourceWarehouse: "FINISHED_GOODS",
      destinationWarehouse: "RETURNED",
      quantity: 3,
      reason: "반품 창고 분리",
      actorId: userId
    });

    const balances = await prisma.warehouseStock.findMany({
      where: { reagentLotId: lot.id },
      orderBy: { warehouse: "asc" }
    });
    expect(balances.map((balance) => [balance.warehouse, balance.quantity]))
      .toEqual([["FINISHED_GOODS", 7], ["RETURNED", 5]]);
    expect(balances.reduce((total, balance) => total + balance.quantity, 0)).toBe(totalBefore);
    expect(await prisma.stockMovement.count({
      where: {
        reagentLotId: lot.id,
        type: "TRANSFER",
        warehouse: "FINISHED_GOODS",
        destinationWarehouse: "RETURNED",
        quantity: 3
      }
    })).toBe(1);
    expect(await prisma.auditLog.count({
      where: { actorId: userId, action: "STOCK_TRANSFER" }
    })).toBeGreaterThan(0);
  });

  it("allocates distinct order numbers for concurrent order creation", async () => {
    const now = new Date("2099-12-31T03:00:00.000Z");
    const input = {
      clientId,
      memo: "동시 주문 등록 통합 테스트",
      items: [{ allergenId, quantity: 1 }],
      actorId: userId,
      now
    };

    const [first, second] = await Promise.all([
      createOrderValue(prisma, input),
      createOrderValue(concurrentPrisma, input)
    ]);

    expect(new Set([first.orderNo, second.orderNo]).size).toBe(2);
    expect(first.orderNo).toMatch(/^ORD-20991231-\d{3}$/);
    expect(second.orderNo).toMatch(/^ORD-20991231-\d{3}$/);
    expect(await prisma.auditLog.count({
      where: {
        actorId: userId,
        action: "ORDER_CREATE",
        entityId: {
          in: [first.id, second.id]
        }
      }
    })).toBe(2);
  });

  it("rolls back stock and audit writes when a transaction fails", async () => {
    const stock = await prisma.warehouseStock.findFirstOrThrow({
      where: {
        warehouse: "FINISHED_GOODS",
        quantity: { gt: 0 },
        reagentLot: { is: { allergenId } }
      }
    });
    const beforeQuantity = stock.quantity;
    await expect(prisma.$transaction(async (tx) => {
      await tx.warehouseStock.update({
        where: { reagentLotId_warehouse: {
          reagentLotId: stock.reagentLotId,
          warehouse: stock.warehouse
        } },
        data: { quantity: { decrement: 1 } }
      });
      await tx.auditLog.create({ data: { action: "TEST_ROLLBACK", entityType: "LOT", entityId: stock.reagentLotId, description: "rollback", actorId: userId } });
      throw new Error("ROLLBACK");
    })).rejects.toThrow("ROLLBACK");
    expect(await finishedGoodsQuantity(stock.reagentLotId)).toBe(beforeQuantity);
    expect(await prisma.auditLog.count({ where: { action: "TEST_ROLLBACK", actorId: userId } })).toBe(0);
  });

  it("confirms a proactive replacement and ships eligible replacement stock", async () => {
    const originalLot = await createLot({ allergenId, lotNo: `${runId}-replacement-original`, expirationDate: new Date("2030-03-01"), receivedDate: new Date("2029-01-01"), initialQuantity: 2, currentQuantity: 0 });
    await createLot({ allergenId, lotNo: `${runId}-replacement-new`, expirationDate: new Date("2031-01-01"), receivedDate: new Date("2029-01-01"), initialQuantity: 2, currentQuantity: 2 });
    const order = await createOrder(2);
    await prisma.order.update({ where: { id: order.id }, data: { status: "SHIPPED" } });
    const shipment = await prisma.shipment.create({ data: { orderId: order.id, shippedBy: userId, purpose: "ORDER" } });
    const originalItem = await prisma.shipmentItem.create({ data: { shipmentId: shipment.id, reagentLotId: originalLot.id, allergenId, quantity: 2 } });

    const replacement = await confirmReplacement(prisma, { shipmentItemId: originalItem.id, quantity: 1, actorId: userId, now: shipmentNow });
    const completed = await completeReplacement(prisma, { replacementId: replacement.id, disposition: "CLIENT_DISPOSED", actorId: userId, now: shipmentNow });

    expect(completed).toMatchObject({ status: "COMPLETED", confirmedQuantity: 1, returnDisposition: "CLIENT_DISPOSED" });
    expect(await prisma.shipment.findUniqueOrThrow({ where: { id: completed.replacementShipmentId! } })).toMatchObject({ purpose: "REPLACEMENT", status: "SHIPPED", memo: null });
    expect(await prisma.stockMovement.count({ where: { refType: "REPLACEMENT", refId: replacement.id, type: "OUT" } })).toBeGreaterThan(0);
    const originalItems = await prisma.shipmentItem.findMany({ where: { shipmentId: shipment.id } });
    const orderItem = await prisma.orderItem.findFirstOrThrow({ where: { orderId: order.id } });
    await expect(updateShipmentMemo(prisma, shipment.id, userId, "정정", undefined, undefined, {
      snapshot: shipmentItemsSnapshot(originalItems), allocations: [{ orderItemId: orderItem.id, lotId: originalLot.id, warehouse: "FINISHED_GOODS", quantity: 1 }]
    })).rejects.toThrow("SHIPMENT_REPLACEMENT_LINKED");
  });

  it("keeps the unreviewed portion available after a partial exclusion and restores it on cancellation", async () => {
    const lot = await createLot({ allergenId, lotNo: `${runId}-partial-exclusion`, expirationDate: new Date("2030-03-01"), receivedDate: new Date("2029-01-01"), initialQuantity: 10, currentQuantity: 10 });
    const order = await createOrder(10);
    const shipment = await processShipment(prisma, order.id, userId, shipmentNow, [{ lotId: lot.id, warehouse: "FINISHED_GOODS", quantity: 10 }]);
    const item = await prisma.shipmentItem.findFirstOrThrow({ where: { shipmentId: shipment.id } });
    const reviewed = async () => prisma.shipmentItem.findUniqueOrThrow({ where: { id: item.id }, include: { replacements: true } });
    const eligible = () => prisma.shipmentItem.count({ where: { id: item.id, ...replacementCandidateWhere(prisma, new Date("2030-03-16")) } });
    const review = (quantity: number, reason: string, exclude = false) => confirmReplacement(prisma, { shipmentItemId: item.id, quantity, actorId: userId, now: shipmentNow, ...(exclude ? { excludeReason: reason } : { reason }) });

    const excluded = await review(3, "3개 사용 완료", true);
    expect(excluded).toMatchObject({ status: "EXCLUDED", confirmedQuantity: 3, exclusionReason: "3개 사용 완료" });
    expect(remainingExpiryQuantity(await reviewed())).toBe(7);
    expect(await eligible()).toBe(1);
    await expect(review(8, "초과 확정")).rejects.toThrow("REPLACEMENT_QUANTITY_EXCEEDS_SHIPMENT");
    const confirmed = await review(4, "거래처 잔량 확인");
    expect(confirmed).toMatchObject({ reason: "거래처 잔량 확인", confirmedQuantity: 4 });
    expect(remainingExpiryQuantity(await reviewed())).toBe(3);
    const last = await review(3, "나머지 사용 완료", true);
    expect(remainingExpiryQuantity(await reviewed())).toBe(0);
    expect(await eligible()).toBe(0);
    await cancelReplacement(prisma, { replacementId: excluded.id, actorId: userId, reason: "제외 수량 재확인" });
    expect(remainingExpiryQuantity(await reviewed())).toBe(3);
    expect(await eligible()).toBe(1);
    await cancelReplacement(prisma, { replacementId: confirmed.id, actorId: userId, reason: "교환 확정 취소" });
    expect(await reviewed()).toMatchObject({ replacementReservedQuantity: 0, expiryReviewedQuantity: 3 });
    expect(remainingExpiryQuantity(await reviewed())).toBe(7);
    await cancelReplacement(prisma, { replacementId: last.id, actorId: userId, reason: "제외 취소" });
    expect(await reviewed()).toMatchObject({ replacementReservedQuantity: 0, expiryReviewedQuantity: 0 });
    expect(remainingExpiryQuantity(await reviewed())).toBe(10);
  });

  it("records a prior-day shipment separately from registration and validates LOTs against the shipment date", async () => {
    const expiredAtRegistration = await createLot({ allergenId, lotNo: `${runId}-backdated`, expirationDate: new Date("2030-01-14"), receivedDate: new Date("2029-01-01"), initialQuantity: 2, currentQuantity: 2 });
    const receivedAfterShipment = await createLot({ allergenId, lotNo: `${runId}-received-later`, expirationDate: new Date("2031-01-01"), receivedDate: new Date("2030-01-15"), initialQuantity: 1, currentQuantity: 1 });
    const order = await createOrder(2);
    const allocation = [{ lotId: expiredAtRegistration.id, warehouse: "FINISHED_GOODS", quantity: 2 }];
    const laterAllocation = [{ lotId: receivedAfterShipment.id, warehouse: "FINISHED_GOODS", quantity: 1 }];

    await expect(processShipment(prisma, order.id, userId, shipmentNow, allocation, undefined, "2030-02-30"))
      .rejects.toThrow("SHIPMENT_DATE_INVALID");
    await expect(processShipment(prisma, order.id, userId, shipmentNow, allocation, undefined, "2030-01-16"))
      .rejects.toThrow("SHIPMENT_DATE_FUTURE");
    await expect(processShipment(prisma, order.id, userId, shipmentNow, laterAllocation, undefined, "2030-01-14"))
      .rejects.toThrow("INVALID_ALLOCATION");
    expect(await finishedGoodsQuantity(expiredAtRegistration.id)).toBe(2);

    const result = await processShipment(prisma, order.id, userId, shipmentNow, allocation, undefined, "2030-01-14");
    const shipment = await prisma.shipment.findUniqueOrThrow({ where: { id: result.id } });
    expect(shipment.shipmentDate).toEqual(new Date("2030-01-14T00:00:00.000Z"));
    expect(shipment.shippedAt).toEqual(shipmentNow);
    expect(await finishedGoodsQuantity(expiredAtRegistration.id)).toBe(0);
    expect(await finishedGoodsQuantity(receivedAfterShipment.id)).toBe(1);
    expect(await prisma.auditLog.findFirstOrThrow({ where: { action: "SHIPMENT_CREATE", entityId: shipment.id } }))
      .toMatchObject({ description: expect.stringContaining("실제 출고일 2030-01-14") });
  });

  it("corrects the actual shipment date without changing registration time, shipped quantities or movements", async () => {
    const today = koreaDateKey();
    const yesterday = addDateOnlyDays(today, -1).toISOString().slice(0, 10);
    const correctedDate = addDateOnlyDays(today, -2);
    const correctedDateKey = correctedDate.toISOString().slice(0, 10);
    const beforeReceipt = addDateOnlyDays(today, -3).toISOString().slice(0, 10);
    const tomorrow = addDateOnlyDays(today, 1).toISOString().slice(0, 10);
    const lot = await createLot({ allergenId, lotNo: `${runId}-date-correction`, expirationDate: addDateOnlyDays(today, -1), receivedDate: correctedDate, initialQuantity: 2, currentQuantity: 2 });
    const order = await createOrder(2);
    const result = await processShipment(prisma, order.id, userId, undefined, [{ lotId: lot.id, warehouse: "FINISHED_GOODS", quantity: 2 }], "메".repeat(500), yesterday);
    const original = await prisma.shipment.findUniqueOrThrow({ where: { id: result.id } });
    const movement = await prisma.stockMovement.findFirstOrThrow({ where: { refType: "SHIPMENT", refId: result.id } });
    expect(original.memo).toBe("메".repeat(500));

    await expect(updateShipmentMemo(prisma, result.id, userId, "invalid", undefined, beforeReceipt)).rejects.toThrow("SHIPMENT_DATE_LOT_INVALID");
    await expect(updateShipmentMemo(prisma, result.id, userId, "invalid", undefined, today)).rejects.toThrow("SHIPMENT_DATE_LOT_INVALID");
    await expect(updateShipmentMemo(prisma, result.id, userId, "invalid", undefined, tomorrow)).rejects.toThrow("SHIPMENT_DATE_FUTURE");
    expect(await prisma.shipment.findUniqueOrThrow({ where: { id: result.id } })).toMatchObject({
      shipmentDate: original.shipmentDate, memo: original.memo
    });

    await updateShipmentMemo(prisma, result.id, userId, original.memo, undefined, correctedDateKey);

    expect(await prisma.shipment.findUniqueOrThrow({ where: { id: result.id } })).toMatchObject({
      shipmentDate: correctedDate, shippedAt: original.shippedAt, memo: original.memo
    });
    expect(await prisma.shipmentItem.count({ where: { shipmentId: result.id, quantity: 2 } })).toBe(1);
    expect(await finishedGoodsQuantity(lot.id)).toBe(0);
    expect(await prisma.stockMovement.findUniqueOrThrow({ where: { id: movement.id } })).toEqual(movement);
    expect(await prisma.auditLog.findFirstOrThrow({ where: { action: "SHIPMENT_UPDATE", entityId: result.id } }))
      .toMatchObject({ description: expect.stringContaining(`${yesterday} → ${correctedDateKey}`) });
  });

  it("ships different order items from their selected warehouses and rejects a LOT assigned to the wrong item", async () => {
    const secondAllergen = await prisma.allergen.create({ data: { code: `${runId}-second`, name: "Second reagent" } });
    secondaryAllergenId = secondAllergen.id;
    const firstLot = await createLot({ allergenId, lotNo: `${runId}-multi-first`, expirationDate: new Date("2031-01-01"), receivedDate: new Date("2029-01-01"), initialQuantity: 2, currentQuantity: 2 });
    const secondLot = await createLot({ allergenId: secondaryAllergenId, lotNo: `${runId}-multi-second`, expirationDate: new Date("2031-01-01"), receivedDate: new Date("2029-01-01"), initialQuantity: 3, currentQuantity: 0 });
    await prisma.warehouseStock.create({ data: { reagentLotId: secondLot.id, warehouse: "SAMPLE", quantity: 3 } });
    const order = await prisma.order.create({
      data: { orderNo: `${runId}-multi-warehouse-order`, clientId, createdBy: userId, items: { create: [{ allergenId, quantity: 2 }, { allergenId: secondaryAllergenId, quantity: 3 }] } },
      include: { items: true }
    });
    const firstItem = order.items.find((item) => item.allergenId === allergenId)!;
    const secondItem = order.items.find((item) => item.allergenId === secondaryAllergenId)!;
    const allocations = [
      { orderItemId: firstItem.id, lotId: firstLot.id, warehouse: "FINISHED_GOODS", quantity: 2 },
      { orderItemId: secondItem.id, lotId: secondLot.id, warehouse: "SAMPLE", quantity: 3 }
    ];

    await expect(processShipment(prisma, order.id, userId, shipmentNow, [
      { ...allocations[0], orderItemId: secondItem.id }, allocations[1]
    ])).rejects.toThrow("INVALID_ALLOCATION");
    expect(await finishedGoodsQuantity(firstLot.id)).toBe(2);

    const shipment = await processShipment(prisma, order.id, userId, shipmentNow, allocations);
    expect(shipment.memo).toBeNull();
    expect(await prisma.shipmentItem.findMany({ where: { shipmentId: shipment.id }, select: { reagentLotId: true, warehouse: true, quantity: true } }))
      .toEqual(expect.arrayContaining([
        { reagentLotId: firstLot.id, warehouse: "FINISHED_GOODS", quantity: 2 },
        { reagentLotId: secondLot.id, warehouse: "SAMPLE", quantity: 3 }
      ]));
    expect(await finishedGoodsQuantity(firstLot.id)).toBe(0);
    expect(await prisma.warehouseStock.findUniqueOrThrow({ where: { reagentLotId_warehouse: { reagentLotId: secondLot.id, warehouse: "SAMPLE" } } }))
      .toMatchObject({ quantity: 0 });
  });

  it("corrects shipment products, LOTs and quantities atomically, synchronizes shortages, and preserves reversibility", async () => {
    const secondAllergen = await prisma.allergen.create({ data: { code: `${runId}-correction`, name: "Correction reagent" } });
    correctionAllergenId = secondAllergen.id;
    const common = { expirationDate: new Date("2031-01-01"), receivedDate: new Date("2029-01-01") };
    const oldFirst = await createLot({ ...common, allergenId, lotNo: `${runId}-correction-old`, initialQuantity: 4, currentQuantity: 4 });
    const newFirst = await createLot({ ...common, allergenId, lotNo: `${runId}-correction-new`, initialQuantity: 4, currentQuantity: 4 });
    const secondLot = await createLot({ ...common, allergenId: secondAllergen.id, lotNo: `${runId}-correction-second`, initialQuantity: 3, currentQuantity: 3 });
    const order = await prisma.order.create({ data: {
      orderNo: `${runId}-correction-order`, clientId, createdBy: userId,
      items: { create: [{ allergenId, quantity: 4 }, { allergenId: secondAllergen.id, quantity: 3 }] }
    }, include: { items: true } });
    const firstItem = order.items.find((item) => item.allergenId === allergenId)!;
    const secondItem = order.items.find((item) => item.allergenId === secondAllergen.id)!;
    const initial = await processShipment(prisma, order.id, userId, shipmentNow, [
      { lotId: oldFirst.id, warehouse: "FINISHED_GOODS", quantity: 4, orderItemId: firstItem.id },
      { lotId: secondLot.id, warehouse: "FINISHED_GOODS", quantity: 1, orderItemId: secondItem.id }
    ], "부분 출고");
    const originalItems = await prisma.shipmentItem.findMany({ where: { shipmentId: initial.id } });
    const snapshot = shipmentItemsSnapshot(originalItems);
    const allocations = [
      { lotId: newFirst.id, warehouse: "FINISHED_GOODS", quantity: 3, orderItemId: firstItem.id },
      { lotId: secondLot.id, warehouse: "FINISHED_GOODS", quantity: 3, orderItemId: secondItem.id }
    ];
    const correct = (items: typeof allocations, expectedSnapshot: string) => updateShipmentMemo(prisma, initial.id, userId, "출고 정정", undefined, undefined, { snapshot: expectedSnapshot, allocations: items });
    const currentSnapshot = async () => shipmentItemsSnapshot(await prisma.shipmentItem.findMany({ where: { shipmentId: initial.id } }));

    await expect(correct([{ ...allocations[0], quantity: 5 }, allocations[1]], snapshot)).rejects.toThrow("SHIPMENT_QUANTITY_EXCEEDS_ORDER");
    await expect(correct([{ ...allocations[0], orderItemId: "outside-order" }, allocations[1]], snapshot)).rejects.toThrow("INVALID_ALLOCATION");
    await expect(updateShipmentMemo(prisma, initial.id, userId, null, undefined, undefined, { snapshot, allocations })).rejects.toThrow("PARTIAL_SHIPMENT_MEMO_REQUIRED");
    expect(await finishedGoodsQuantity(oldFirst.id)).toBe(0);
    expect(await finishedGoodsQuantity(newFirst.id)).toBe(4);
    expect(await finishedGoodsQuantity(secondLot.id)).toBe(2);

    const pending = {
      id: initial.shortageOrder!.id, mode: "edit" as const, reason: "부분 수량 변경",
      revision: 0, items: [{ allergenId: secondAllergen.id, quantity: 1 }]
    };
    const actor = { id: userId, role: "SHIPMENT_MANAGER" as const };
    await changeShortage(prisma, actor, pending);
    await expect(correct(allocations, snapshot)).rejects.toThrow("SHORTAGE_ADJUSTED");
    const switchedLot = [
      { ...allocations[0], quantity: 4 },
      { ...allocations[1], quantity: 1 }
    ];
    await correct(switchedLot, snapshot);
    expect(await prisma.orderItem.findMany({ where: { orderId: pending.id } })).toMatchObject([{ quantity: 1 }]);
    await changeShortage(prisma, actor, { ...pending, revision: 1, items: [{ allergenId: secondAllergen.id, quantity: 2 }] });
    await correct([{ ...switchedLot[0], quantity: 3 }, switchedLot[1]], await currentSnapshot());
    const twoItems = [{ allergenId, quantity: 1 }, { allergenId: secondAllergen.id, quantity: 2 }];
    const multi = { ...pending, revision: 3, items: [twoItems[0], { ...twoItems[1], quantity: 0 }] };
    await changeShortage(prisma, actor, multi);
    expect(await prisma.orderItem.findMany({ where: { orderId: pending.id } })).toMatchObject([twoItems[0]]);
    const restoreLine = { ...pending, revision: 4, items: twoItems };
    await expect(changeShortage(prisma, actor, restoreLine)).rejects.toThrow("FORBIDDEN");
    await changeShortage(prisma, { id: userId, role: "ADMIN" }, restoreLine);
    await correct([{ ...switchedLot[0], lotId: oldFirst.id }, switchedLot[1]], await currentSnapshot());
    await correct(allocations, await currentSnapshot());
    expect(await prisma.shipment.findUniqueOrThrow({ where: { id: initial.id } })).toMatchObject({ fulfillmentStatus: "PARTIAL", shippedAt: initial.shippedAt });
    expect(await finishedGoodsQuantity(oldFirst.id)).toBe(4);
    expect(await finishedGoodsQuantity(newFirst.id)).toBe(1);
    expect(await finishedGoodsQuantity(secondLot.id)).toBe(0);
    const shortageId = initial.shortageOrder!.id;
    expect(await prisma.orderItem.findMany({ where: { orderId: shortageId }, select: { allergenId: true, quantity: true } })).toEqual([{ allergenId, quantity: 1 }]);
    await expect(correct(allocations, snapshot)).rejects.toThrow("SHIPMENT_ITEMS_CHANGED");

    await correct([{ ...allocations[0], quantity: 4 }, allocations[1]], await currentSnapshot());
    expect(await prisma.shipment.findUniqueOrThrow({ where: { id: initial.id } })).toMatchObject({ fulfillmentStatus: "NORMAL" });
    expect(await prisma.order.findUniqueOrThrow({ where: { id: shortageId } })).toMatchObject({ status: "CANCELLED" });
    await correct(allocations, await currentSnapshot());
    expect(await prisma.order.findUniqueOrThrow({ where: { id: shortageId } })).toMatchObject({ status: "RECEIVED" });
    const shortageShipment = await processShipment(prisma, shortageId, userId, shipmentNow, [{ lotId: oldFirst.id, warehouse: "FINISHED_GOODS", quantity: 1 }]);
    await expect(correct([{ ...allocations[0], quantity: 4 }, allocations[1]], await currentSnapshot())).rejects.toThrow("SHORTAGE_REORDER_ALREADY_SHIPPED");
    await reverseShipment(prisma, shortageShipment.id, userId, "정정 검증");
    await reverseShipment(prisma, initial.id, userId, "정정 후 취소 검증");
    expect(await finishedGoodsQuantity(oldFirst.id)).toBe(4);
    expect(await finishedGoodsQuantity(newFirst.id)).toBe(4);
    expect(await finishedGoodsQuantity(secondLot.id)).toBe(3);
    expect(await prisma.stockMovement.count({ where: { refId: initial.id, refType: "SHIPMENT_CORRECTION" } })).toBeGreaterThan(0);
    const movementRows = await listMovementExportRows(prisma, { q: order.orderNo, searchBy: "reason" });
    const correctionRows = movementRows.filter((row) => row.refType === "SHIPMENT_CORRECTION");
    expect(correctionRows.length).toBeGreaterThan(0);
    expect(correctionRows.every((row) => row.orderNo === order.orderNo)).toBe(true);
  });

  it("creates a new shortage order when a full shipment is corrected across warehouses", async () => {
    const lot = await createLot({ allergenId, lotNo: `${runId}-correction-warehouse`, expirationDate: new Date("2031-01-01"), receivedDate: new Date("2029-01-01"), initialQuantity: 4, currentQuantity: 4 });
    await prisma.warehouseStock.create({ data: { reagentLotId: lot.id, warehouse: "SAMPLE", quantity: 3 } });
    const order = await prisma.order.create({ data: {
      orderNo: `${runId}-correction-warehouse-order`, clientId, createdBy: userId,
      items: { create: { allergenId, quantity: 4 } }
    }, include: { items: true } });
    const shipment = await processShipment(prisma, order.id, userId, shipmentNow, [{ lotId: lot.id, warehouse: "FINISHED_GOODS", quantity: 4 }]);
    expect(shipment.shortageOrder).toBeNull();
    const snapshot = shipmentItemsSnapshot(await prisma.shipmentItem.findMany({ where: { shipmentId: shipment.id } }));
    await updateShipmentMemo(prisma, shipment.id, userId, "출고 창고 및 수량 정정", undefined, undefined, {
      snapshot, allocations: [{ orderItemId: order.items[0].id, lotId: lot.id, warehouse: "SAMPLE", quantity: 3 }]
    });
    const corrected = await prisma.shipment.findUniqueOrThrow({ where: { id: shipment.id }, include: { items: true, shortageReorder: { include: { items: true } } } });
    expect(corrected.fulfillmentStatus).toBe("PARTIAL");
    expect(corrected.items).toMatchObject([{ warehouse: "SAMPLE", quantity: 3 }]);
    expect(corrected.shortageReorder).toMatchObject({ status: "RECEIVED", items: [{ allergenId, quantity: 1 }] });
    expect(await finishedGoodsQuantity(lot.id)).toBe(4);
    expect(await prisma.warehouseStock.findUniqueOrThrow({ where: { reagentLotId_warehouse: { reagentLotId: lot.id, warehouse: "SAMPLE" } } })).toMatchObject({ quantity: 0 });
    await reverseShipment(prisma, shipment.id, userId, "정정 출고 취소 검증");
    expect(await finishedGoodsQuantity(lot.id)).toBe(4);
    expect(await prisma.warehouseStock.findUniqueOrThrow({ where: { reagentLotId_warehouse: { reagentLotId: lot.id, warehouse: "SAMPLE" } } })).toMatchObject({ quantity: 3 });
    expect(await prisma.order.findUniqueOrThrow({ where: { id: corrected.shortageReorder!.id } })).toMatchObject({ status: "CANCELLED" });
  });

  it("tracks cumulative replacement quantities, validates actual dates and warehouses, and reverses corrected replacement stock", async () => {
    const common = { allergenId, receivedDate: new Date("2029-01-01"), expirationDate: new Date("2031-01-01") };
    const original = await createLot({ ...common, lotNo: `${runId}-after-original`, initialQuantity: 4, currentQuantity: 4 });
    const valid = await createLot({ ...common, lotNo: `${runId}-after-valid`, initialQuantity: 3, currentQuantity: 3 });
    const alternate = await createLot({ ...common, lotNo: `${runId}-after-alternate`, initialQuantity: 4, currentQuantity: 0 });
    await prisma.warehouseStock.create({ data: { reagentLotId: alternate.id, warehouse: "SAMPLE", quantity: 4 } });
    const expired = await createLot({ ...common, expirationDate: new Date("2030-01-12"), lotNo: `${runId}-after-expired`, initialQuantity: 2, currentQuantity: 2 });
    const order = await prisma.order.create({ data: { orderNo: `${runId}-after-order`, clientId, createdBy: userId, items: { create: { allergenId, quantity: 4 } } } });
    const shipment = await processShipment(prisma, order.id, userId, shipmentNow, [{ lotId: original.id, warehouse: "FINISHED_GOODS", quantity: 4 }], undefined, "2030-01-10");
    const item = await prisma.shipmentItem.findFirstOrThrow({ where: { shipmentId: shipment.id } });
    const register = (quantity: number) => registerDefectReplacement(prisma, { shipmentItemId: item.id, quantity, actorId: userId, reason: "테스트 하자", now: shipmentNow });
    const first = await register(2), second = await register(1);
    await expect(register(2)).rejects.toThrow("REPLACEMENT_QUANTITY_EXCEEDS_SHIPMENT");
    await expect(reverseShipment(prisma, shipment.id, userId, "원출고 취소")).rejects.toThrow("SHIPMENT_REPLACEMENT_LINKED");
    const finish = (lotId: string) => completeReplacement(prisma, { replacementId: first.id, actorId: userId, now: shipmentNow, shipmentDate: "2030-01-14", disposition: "NOT_COLLECTED", allocations: [{ lotId, warehouse: "FINISHED_GOODS", quantity: 2 }] });
    await expect(finish(expired.id)).rejects.toThrow("REPLACEMENT_ALLOCATION_INVALID");
    const completed = await finish(valid.id);
    expect(await finishedGoodsQuantity(valid.id)).toBe(1);
    expect(await prisma.shipment.findUniqueOrThrow({ where: { id: completed.replacementShipmentId! } })).toMatchObject({ shipmentDate: new Date("2030-01-14"), shippedAt: shipmentNow });
    const snapshot = shipmentItemsSnapshot(await prisma.shipmentItem.findMany({ where: { shipmentId: completed.replacementShipmentId! } }));
    await updateCompletedReplacement(prisma, { replacementId: first.id, actorId: userId, now: shipmentNow, shipmentDate: "2030-01-14", memo: "제조번호 정정", disposition: "COLLECTED_PENDING_DISPOSAL", returnDate: "2030-01-15", returnNote: "회수 확인", correction: { snapshot, allocations: [{ orderItemId: item.id, lotId: alternate.id, warehouse: "SAMPLE", quantity: 3 }] } });
    expect(await finishedGoodsQuantity(valid.id)).toBe(3);
    expect(await prisma.warehouseStock.findUniqueOrThrow({ where: { reagentLotId_warehouse: { reagentLotId: alternate.id, warehouse: "SAMPLE" } } })).toMatchObject({ quantity: 1 });
    expect(await prisma.shipmentItem.findUniqueOrThrow({ where: { id: item.id } })).toMatchObject({ replacementReservedQuantity: 4 });
    expect(await prisma.replacement.findUniqueOrThrow({ where: { id: first.id } })).toMatchObject({ confirmedQuantity: 3, returnDisposition: "COLLECTED_PENDING_DISPOSAL", returnProcessedAt: new Date("2030-01-15") });
    await expect(register(1)).rejects.toThrow("REPLACEMENT_QUANTITY_EXCEEDS_SHIPMENT");
    await cancelReplacement(prisma, { replacementId: first.id, actorId: userId, reason: "교환 정정 후 취소" });
    await cancelReplacement(prisma, { replacementId: second.id, actorId: userId, reason: "미출고 교환 취소" });
    expect(await prisma.warehouseStock.findUniqueOrThrow({ where: { reagentLotId_warehouse: { reagentLotId: alternate.id, warehouse: "SAMPLE" } } })).toMatchObject({ quantity: 4 });
    expect(await prisma.shipmentItem.findUniqueOrThrow({ where: { id: item.id } })).toMatchObject({ replacementReservedQuantity: 0 });
    const movements = await listMovementExportRows(prisma, { q: first.replacementNo, searchBy: "reason" });
    expect(movements.length).toBeGreaterThan(1);
    expect(movements.every((movement) => movement.orderNo === order.orderNo && movement.refType === "REPLACEMENT")).toBe(true);
    await reverseShipment(prisma, shipment.id, userId, "교환 취소 후 원출고 취소");
    expect(await finishedGoodsQuantity(original.id)).toBe(4);
  });
});
