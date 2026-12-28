import { prisma } from "@/lib/prisma";
import { shortageLines } from "@/services/shortage-service";
import { handleDataSourceError } from "@/lib/data-source";
import { formatKoreaDateTime, inclusiveDateRange, koreaDateKey } from "@/lib/date";
import { allergens, findAllergen, findClient, formatDate, orderItemSummary, orders } from "../reagent-data";
import { type OrderOriginLabel, type OrderStatus, type ShipmentFulfillmentLabel } from "../reagent-data";
import { PAGE_SIZE,pageMeta,paginateRows,type PageMeta } from "@/lib/pagination";
import { PENDING_SHIPMENT_ORDER_STATUSES, pendingShipmentOrderWhere } from "@/domain/pending-shipment";
import { orderStatusLabel } from "@/domain/order-status";
import { shipmentAllocationKey, shipmentItemsSnapshot } from "@/domain/shipment-correction";
import { shipmentMemoText } from "@/domain/shipment-memo";
import type { ItemQuantity } from "../item-quantity-summary";
import type { Prisma } from "@prisma/client";
import {
  buildTableSearchWhere,
  matchesTableSearchColumn,
  tableSearchColumnOptions,
  type TableSearchColumnDefinition
} from "@/lib/table-search-filter";

const shipmentOrderSearchColumns = [
  { label: "주문번호", value: "orderNo", where: (q: string) => ({ orderNo: { contains: q, mode: "insensitive" as const } }) },
  { label: "거래처", value: "clientName", where: (q: string) => ({ client: { is: { name: { contains: q, mode: "insensitive" as const } } } }) },
  { label: "거래처 담당자", value: "clientManager", where: (q: string) => ({ client: { is: { managerName: { contains: q, mode: "insensitive" as const } } } }) },
  { label: "처리자", value: "processor", where: (q: string) => ({ creator: { is: { name: { contains: q, mode: "insensitive" as const } } } }) },
  { label: "시약명", value: "allergenName", where: (q: string) => ({ items: { some: { allergen: { is: { name: { contains: q, mode: "insensitive" as const } } } } } }) },
  { label: "시약 코드", value: "allergenCode", where: (q: string) => ({ items: { some: { allergen: { is: { code: { contains: q, mode: "insensitive" as const } } } } } }) },
  { label: "상태", value: "status", where: (q: string) => ({
    status: { in: PENDING_SHIPMENT_ORDER_STATUSES.filter((status) => orderStatusLabel(status).includes(q)) }
  }) }
] satisfies readonly TableSearchColumnDefinition<Prisma.OrderWhereInput>[];

export const shipmentOrderSearchColumnOptions = tableSearchColumnOptions(shipmentOrderSearchColumns);

export const shipmentOrderStatusSearchOptions = [
  { label: "전체 상태", value: "" },
  ...PENDING_SHIPMENT_ORDER_STATUSES.map((status) => ({ label: orderStatusLabel(status), value: orderStatusLabel(status) }))
];

const shipmentHistoryStatusFilters = [
  { label: mapShipmentFulfillmentStatus("SHIPPED", "NORMAL"), where: { status: "SHIPPED", fulfillmentStatus: "NORMAL" } },
  { label: mapShipmentFulfillmentStatus("SHIPPED", "PARTIAL"), where: { status: "SHIPPED", fulfillmentStatus: "PARTIAL" } },
  { label: mapShipmentFulfillmentStatus("CANCELLED", "NORMAL"), where: { status: "CANCELLED" } }
] satisfies readonly { label: ShipmentFulfillmentLabel; where: Prisma.ShipmentWhereInput }[];

const shipmentHistorySearchColumns = [
  { label: "주문번호", value: "orderNo", where: (q: string) => ({ order: { is: { orderNo: { contains: q, mode: "insensitive" as const } } } }) },
  { label: "거래처", value: "clientName", where: (q: string) => ({ order: { is: { client: { is: { name: { contains: q, mode: "insensitive" as const } } } } } }) },
  { label: "처리자", value: "processor", where: (q: string) => ({ shipper: { is: { name: { contains: q, mode: "insensitive" as const } } } }) },
  { label: "시약명", value: "allergenName", where: (q: string) => ({ items: { some: { reagentLot: { is: { allergen: { is: { name: { contains: q, mode: "insensitive" as const } } } } } } } }) },
  { label: "시약 코드", value: "allergenCode", where: (q: string) => ({ items: { some: { reagentLot: { is: { allergen: { is: { code: { contains: q, mode: "insensitive" as const } } } } } } } }) },
  { label: "출고 메모", value: "memo", where: (q: string) => ({ memo: { contains: q, mode: "insensitive" as const } }) },
  { label: "상태", value: "status", where: (q: string) => ({
    OR: shipmentHistoryStatusFilters
      .filter(({ label }) => label.replaceAll(" ", "").includes(q.replaceAll(" ", "")))
      .map(({ where }) => where)
  }) }
] satisfies readonly TableSearchColumnDefinition<Prisma.ShipmentWhereInput>[];

export const shipmentHistorySearchColumnOptions = tableSearchColumnOptions(shipmentHistorySearchColumns);

export const shipmentHistoryStatusSearchOptions = [
  { label: "전체 상태", value: "" },
  ...shipmentHistoryStatusFilters.map(({ label }) => ({ label, value: label }))
];

export type ShipmentOrderRow = {
  shortageRevision?: number;
  shortage?: {
    parentNo: string;
    date: string;
    reason: string | null;
    lines: ReturnType<typeof shortageLines>;
  };
  id: string;
  orderNo: string;
  clientName: string;
  clientManager: string;
  processorName: string;
  orderDate: string;
  items: string;
  itemDetails: ItemQuantity[];
  memo: string;
  origin: OrderOriginLabel;
  status: OrderStatus;
  source: "database" | "sample";
  allocationItems?: ShipmentAllocationItemRow[];
};

export type ShipmentOrderOrigin = "MANUAL" | "SHORTAGE_REORDER" | "CANCELLED";

export type ShipmentAllocationItemRow = {
  id: string;
  code: string;
  name: string;
  quantity: number;
  availableQuantity: number;
  lots: Array<{
    id: string;
    lotId: string;
    lotNo: string;
    warehouse: string;
    warehouseName: string;
    receivedDate: string;
    expirationDate: string;
    currentQuantity: number;
    recommendedQuantity: number;
  }>;
};

export type ShipmentHistoryRow = {
  id: string;
  orderId: string;
  orderNo: string;
  clientName: string;
  processorName: string;
  shipmentDate: string;
  registeredAt: string;
  itemSummary: string;
  itemDetails: ItemQuantity[];
  memo: string;
  editableMemo: string;
  orderImage: { fileName: string; byteSize: number } | null;
  status: ShipmentFulfillmentLabel;
  canEdit: boolean;
  canCancel: boolean;
  cancellationBlockedReason?: string;
  correctionBlockedReason?: string;
  correctionData?: ShipmentCorrectionData;
  source: "database" | "sample";
};

export type ShipmentCorrectionData = {
  snapshot: string;
  orderItems: { id: string; allergenId: string; code: string; name: string; quantity: number }[];
  allocations: { id: string; orderItemId: string; stockId: string; quantity: number }[];
  stocks: {
    id: string; allergenId: string; lotId: string; lotNo: string; warehouse: string; warehouseName: string;
    quantity: number; receivedDate: string; expirationDate: string; selectable: boolean;
  }[];
};

function mapOrderOrigin(origin: "MANUAL" | "SHORTAGE_REORDER"): OrderOriginLabel {
  return origin === "SHORTAGE_REORDER" ? "출고예정" : "신규주문";
}

function mapShipmentFulfillmentStatus(
  status: "SHIPPED" | "CANCELLED",
  fulfillmentStatus: "NORMAL" | "PARTIAL"
): ShipmentFulfillmentLabel {
  if (status === "CANCELLED") return "취소";
  return fulfillmentStatus === "PARTIAL" ? "부분 출고" : "정상 출고";
}

function sampleShipmentOrders(q = "", searchBy = "ALL", from = "", to = ""): ShipmentOrderRow[] {
  return orders
    .filter((order) => order.status === "접수" || order.status === "준비중")
    .map<ShipmentOrderRow>((order) => {
      const client = findClient(order.clientId);

      return {
        id: String(order.id),
        orderNo: order.orderNo,
        clientName: client?.name ?? "-",
        clientManager: client?.manager ?? "-",
        processorName: "-",
        orderDate: order.orderDate,
        items: orderItemSummary(order),
        itemDetails: order.items.map((item) => ({ code: findAllergen(item.allergenId)?.code ?? "-", quantity: item.quantity })),
        memo: order.memo || "-",
        origin: "신규주문",
        status: order.status,
        source: "sample"
      };
    }).filter((order) => {
      if (from && order.orderDate < from) return false;
      if (to && order.orderDate > to) return false;
      return matchesTableSearchColumn(q, searchBy, {
      orderNo: order.orderNo,
      clientName: order.clientName,
      clientManager: order.clientManager,
      processor: order.processorName,
      allergenName: order.itemDetails.map((item) => {
        const allergen = allergens.find((candidate) => candidate.code === item.code);
        return allergen?.name ?? "";
      }).join(" "),
        allergenCode: order.items,
        status: order.status
      });
    });
}

export async function getShipmentPageData(
  orderPage: number,
  historyPage: number,
  orderQ = "",
  orderSearchBy = "ALL",
  historyQ = "",
  historySearchBy = "ALL",
  orderOrigin: ShipmentOrderOrigin = "SHORTAGE_REORDER",
  dates: { orderFrom?: string; orderTo?: string; historyFrom?: string; historyTo?: string } = {}
): Promise<{
  orders: ShipmentOrderRow[];
  shipmentHistory: ShipmentHistoryRow[];
  orderMeta:PageMeta; historyMeta:PageMeta;
}> {
  try {
    const todayKey = koreaDateKey();
    const orderCreatedAt = inclusiveDateRange({ from: dates.orderFrom, to: dates.orderTo }, "Asia/Seoul");
    const historyShipmentDate = inclusiveDateRange({ from: dates.historyFrom, to: dates.historyTo });
    const orderWhere: Prisma.OrderWhereInput = {
      ...(orderOrigin === "CANCELLED" ? {
        status: "CANCELLED", origin: "SHORTAGE_REORDER", shortageAdjusted: true,
        shortageFromShipment: { is: { status: "SHIPPED" } }
      } : { ...pendingShipmentOrderWhere(), origin: orderOrigin }),
      ...(orderCreatedAt ? { createdAt: orderCreatedAt } : {}),
      ...buildTableSearchWhere<Prisma.OrderWhereInput>(orderOrigin === "CANCELLED" && orderSearchBy === "status" ? undefined : orderQ, orderSearchBy, shipmentOrderSearchColumns)
    };
    const historyWhere = {
      purpose: "ORDER" as const,
      ...(historyShipmentDate ? { shipmentDate: historyShipmentDate } : {}),
      ...buildTableSearchWhere<Prisma.ShipmentWhereInput>(historyQ, historySearchBy, shipmentHistorySearchColumns)
    };
    const [orderTotal,historyTotal]=await Promise.all([prisma.order.count({where:orderWhere}),prisma.shipment.count({where:historyWhere})]);
    const orderMeta=pageMeta(orderPage,orderTotal); const historyMeta=pageMeta(historyPage,historyTotal);
    const warehouses = await prisma.warehouse.findMany({
      select: { code: true, name: true, isActive: true },
      orderBy: { name: "asc" }
    });
    const activeWarehouseCodes = warehouses
      .filter((warehouse) => warehouse.isActive)
      .map((warehouse) => warehouse.code);
    const warehouseNames = new Map(
      warehouses.map((warehouse) => [warehouse.code, warehouse.name])
    );
    const [dbOrders, dbShipments] = await Promise.all([
      prisma.order.findMany({
        where: orderWhere,
        include: {
          shortageFromShipment: { select: {
            shipmentDate: true,
            items: { select: { allergenId: true, quantity: true } },
            order: { select: { orderNo: true, items: { include: { allergen: true } } } }
          } },
          client: true,
          creator: {
            select: {
              name: true
            }
          },
          items: {
            include: {
              allergen: true
            }
          }
        },
        orderBy: {
          createdAt: "asc"
        },skip:orderMeta.skip,take:PAGE_SIZE
      }),
      prisma.shipment.findMany({
        where: historyWhere,
        include: {
          order: {
            include: {
              client: true,
              items: { include: { allergen: true } },
              image: {
                select: { fileName: true, byteSize: true }
              }
            }
          },
          items: {
            include: {
              replacements: { select: { id: true, status: true } },
              reagentLot: {
                include: {
                  allergen: true
                }
              }
            }
          },
          shortageReorder: {
            select: {
              shortageAdjusted: true,
              status: true
            }
          },
          shipper: {
            select: {
              name: true
            }
          }
        },
        orderBy: [{ shipmentDate: "desc" }, { shippedAt: "desc" }, { id: "desc" }],
        skip:historyMeta.skip,take:PAGE_SIZE
      })
    ]);
    const editableHistory = dbShipments.filter((shipment) => shipment.status === "SHIPPED" && shipment.order.status === "SHIPPED" && shipment.items.length > 0 && shipment.shortageReorder?.status !== "SHIPPED" && !shipment.items.some((item) => item.replacements.length));
    const allocationAllergenIds = [...new Set([
      ...dbOrders.flatMap((order) => order.items.map((item) => item.allergenId)),
      ...editableHistory.flatMap((shipment) => shipment.order.items.map((item) => item.allergenId))
    ])];
    const allocationStocks = allocationAllergenIds.length === 0 || activeWarehouseCodes.length === 0 ? [] : await prisma.warehouseStock.findMany({
      where: {
        warehouse: { in: activeWarehouseCodes },
        quantity: { gt: 0 },
        reagentLot: { is: {
          allergenId: { in: allocationAllergenIds },
          isActive: true
        } }
      },
      include: { reagentLot: true },
      orderBy: [
        { reagentLot: { expirationDate: "asc" } },
        { reagentLot: { lotNo: "asc" } },
        { warehouse: "asc" }
      ]
    });

    return {
      orderMeta,historyMeta,
      orders: dbOrders.map((order) => ({
        shortageRevision: order.shortageRevision,
        shortage: order.shortageFromShipment ? {
          parentNo: order.shortageFromShipment.order.orderNo,
          date: order.shortageFromShipment.shipmentDate.toISOString().slice(0, 10),
          reason: order.shortageReason,
          lines: shortageLines(order.shortageFromShipment, order.items)
        } : undefined,
        id: order.id,
        orderNo: order.orderNo,
        clientName: order.client.name,
        clientManager: order.client.managerName ?? "-",
        processorName: order.creator.name,
        orderDate: koreaDateKey(order.createdAt),
        items: order.items.map((item) => `${item.allergen.code} ${item.quantity}`).join(", "),
        itemDetails: order.items.map((item) => ({ code: item.allergen.code, quantity: item.quantity })),
        memo: order.memo || "-",
        origin: mapOrderOrigin(order.origin),
        status: orderStatusLabel(order.status),
        source: "database",
        allocationItems: order.items.map((item) => {
          let remaining = item.quantity;
          const lotsForItem = allocationStocks.filter((stock) => stock.reagentLot.allergenId === item.allergenId).map((stock) => {
            const receivedDate = stock.reagentLot.receivedDate.toISOString().slice(0, 10);
            const expirationDate = stock.reagentLot.expirationDate.toISOString().slice(0, 10);
            const recommendedQuantity = receivedDate <= todayKey && expirationDate >= todayKey
              ? Math.min(remaining, stock.quantity) : 0;
            remaining -= recommendedQuantity;
            return {
              id: `${stock.reagentLotId}:${stock.warehouse}`,
              lotId: stock.reagentLotId,
              lotNo: stock.reagentLot.lotNo,
              warehouse: stock.warehouse,
              warehouseName: warehouseNames.get(stock.warehouse) ?? stock.warehouse,
              receivedDate,
              expirationDate,
              currentQuantity: stock.quantity,
              recommendedQuantity
            };
          });
          return { id: item.id, code: item.allergen.code, name: item.allergen.name, quantity: item.quantity, availableQuantity: lotsForItem.filter((lot) => lot.receivedDate <= todayKey && lot.expirationDate >= todayKey).reduce((sum, lot) => sum + lot.currentQuantity, 0), lots: lotsForItem };
        })
      })),
      shipmentHistory: dbShipments.map((shipment) => {
        const hasActiveReplacement = shipment.items.some((item) => item.replacements.some((row) => row.status === "CONFIRMED" || row.status === "COMPLETED"));
        const correctionBlockedReason = shipment.items.some((item) => item.replacements.length)
          ? "교환 이력이 등록된 출고는 품목을 수정할 수 없습니다."
          : shipment.shortageReorder?.status === "SHIPPED"
            ? "부족분 출고를 먼저 취소한 후 품목을 수정하세요."
            : shipment.status === "SHIPPED" && (shipment.order.status !== "SHIPPED" || !shipment.items.length || !shipment.items.every((item) => shipment.order.items.some((ordered) => ordered.allergenId === item.allergenId)))
              ? "원주문과 출고 품목이 일치하는지 확인한 후 정정할 수 있습니다."
              : undefined;
        let correctionData: ShipmentCorrectionData | undefined;
        if (shipment.status === "SHIPPED" && !correctionBlockedReason && shipment.order.items.length) {
          const orderItems = shipment.order.items.map((item) => ({ id: item.id, allergenId: item.allergenId, code: item.allergen.code, name: item.allergen.name, quantity: item.quantity }));
          const orderItemByAllergen = new Map(orderItems.map((item) => [item.allergenId, item.id]));
          if (shipment.items.every((item) => orderItemByAllergen.has(item.allergenId))) {
            const availableStocks = new Map<string, ShipmentCorrectionData["stocks"][number]>();
            for (const stock of allocationStocks) {
              if (!orderItemByAllergen.has(stock.reagentLot.allergenId)) continue;
              const id = shipmentAllocationKey(stock.reagentLotId, stock.warehouse);
              availableStocks.set(id, {
                id, allergenId: stock.reagentLot.allergenId, lotId: stock.reagentLotId, lotNo: stock.reagentLot.lotNo,
                warehouse: stock.warehouse, warehouseName: warehouseNames.get(stock.warehouse) ?? stock.warehouse,
                quantity: stock.quantity, receivedDate: stock.reagentLot.receivedDate.toISOString().slice(0, 10),
                expirationDate: stock.reagentLot.expirationDate.toISOString().slice(0, 10), selectable: true
              });
            }
            for (const item of shipment.items) {
              const id = shipmentAllocationKey(item.reagentLotId, item.warehouse);
              const stock = availableStocks.get(id) ?? {
                id, allergenId: item.allergenId, lotId: item.reagentLotId, lotNo: item.reagentLot.lotNo,
                warehouse: item.warehouse, warehouseName: warehouseNames.get(item.warehouse) ?? item.warehouse,
                quantity: 0, receivedDate: item.reagentLot.receivedDate.toISOString().slice(0, 10),
                expirationDate: item.reagentLot.expirationDate.toISOString().slice(0, 10),
                selectable: item.reagentLot.isActive && activeWarehouseCodes.includes(item.warehouse)
              };
              stock.quantity += item.quantity;
              availableStocks.set(id, stock);
            }
            correctionData = {
              snapshot: shipmentItemsSnapshot(shipment.items), orderItems, stocks: [...availableStocks.values()],
              allocations: shipment.items.map((item) => ({ id: item.id, orderItemId: orderItemByAllergen.get(item.allergenId)!, stockId: shipmentAllocationKey(item.reagentLotId, item.warehouse), quantity: item.quantity }))
            };
          }
        }
        return ({
        id: shipment.id,
        orderId: shipment.orderId,
        orderNo: shipment.order.orderNo,
        clientName: shipment.order.client.name,
        processorName: shipment.shipper.name,
        shipmentDate: shipment.shipmentDate.toISOString().slice(0, 10),
        registeredAt: formatKoreaDateTime(shipment.shippedAt),
        itemSummary: shipment.items
          .map((item) => `${item.reagentLot.allergen.code} · ${item.reagentLot.lotNo} · ${warehouseNames.get(item.warehouse) ?? item.warehouse} ${item.quantity}`)
          .join(", "),
        itemDetails: shipment.items.map((item) => ({
          code: `${item.reagentLot.allergen.code} · ${item.reagentLot.lotNo} · ${warehouseNames.get(item.warehouse) ?? item.warehouse}`,
          quantity: item.quantity
        })),
        memo: shipmentMemoText(shipment.memo) ?? "-",
        editableMemo: shipmentMemoText(shipment.memo) ?? "",
        orderImage: shipment.order.image,
        status: mapShipmentFulfillmentStatus(shipment.status, shipment.fulfillmentStatus),
        canEdit: shipment.status === "SHIPPED",
        canCancel: shipment.status === "SHIPPED" && shipment.shortageReorder?.status !== "SHIPPED" && !shipment.shortageReorder?.shortageAdjusted && !hasActiveReplacement,
        cancellationBlockedReason: shipment.status === "SHIPPED" && shipment.shortageReorder?.status === "SHIPPED"
          ? "부족분 출고 취소 후 가능"
          : shipment.shortageReorder?.shortageAdjusted ? "원출고 삭제 전 출고예정을 최초 부족분으로 복원하세요."
          : hasActiveReplacement ? "연결된 교환을 먼저 취소하세요." : undefined,
        correctionData,
        correctionBlockedReason,
        source: "database"
      });})
    };
  } catch (error) {
    return handleDataSourceError("shipments", error, () => { const orderData=paginateRows(sampleShipmentOrders(orderQ, orderSearchBy, dates.orderFrom, dates.orderTo).filter(() => orderOrigin === "MANUAL"),orderPage); const historyData=paginateRows<ShipmentHistoryRow>([],historyPage); return ({
      orders: orderData.rows, orderMeta:orderData,
      shipmentHistory: historyData.rows, historyMeta:historyData
    });});
  }
}

export function shipmentSourceLabel(rows: Array<{ source: "database" | "sample" }>) {
  const source = rows[0]?.source ?? "database";

  if (source === "database") {
    return "최신 정보";
  }

  return "예시 정보";
}

export { formatDate };
