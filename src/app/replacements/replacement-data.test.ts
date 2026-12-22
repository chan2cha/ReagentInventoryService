import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  shipmentItemFindMany: vi.fn(),
  replacementFindMany: vi.fn(),
  shipmentItemCount: vi.fn(), replacementCount: vi.fn(), replacementGroupBy: vi.fn(), warehouseFindMany: vi.fn(), warehouseStockFindMany: vi.fn(),
  getReplacementPolicy: vi.fn()
}));

vi.mock("@/lib/prisma", () => ({
  prisma: {
    shipmentItem: { findMany: mocks.shipmentItemFindMany, count: mocks.shipmentItemCount, fields: { quantity: "quantity-field" } },
    replacement: { findMany: mocks.replacementFindMany, count: mocks.replacementCount, groupBy: mocks.replacementGroupBy },
    warehouse: { findMany: mocks.warehouseFindMany }, warehouseStock: { findMany: mocks.warehouseStockFindMany }
  }
}));

vi.mock("@/services/replacement-service", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/services/replacement-service")>(),
  getReplacementPolicy: mocks.getReplacementPolicy
}));

import { getReplacementData } from "./replacement-data";

function shipmentItem() {
  return {
    id: "shipment-item-1",
    quantity: 3,
    replacementReservedQuantity: 0, expiryReviewedQuantity: 0, replacements: [], allergenId: "allergen-1",
    shipment: {
      memo: "냉장 배송 요청\n거래처 확인 필요",
      shipper: { name: "원출고 담당자" },
      order: { orderNo: "ORD-001", client: { name: "테스트 병원" } }
    },
    reagentLot: {
      lotNo: "LOT-001",
      expirationDate: new Date("2026-12-31T00:00:00.000Z"),
      allergen: { code: "R-001", name: "테스트 시약" }
    }
  };
}

function replacement(completer: { name: string } | null, origin = "EXPIRY") {
  return {
    id: completer ? "replacement-complete" : "replacement-confirmed",
    replacementNo: completer ? "REP-002" : "REP-001",
    status: completer ? "COMPLETED" : "CONFIRMED",
    origin,
    reason: null,
    confirmedQuantity: 3,
    returnDisposition: completer ? "NOT_COLLECTED" : null,
    exclusionReason: null,
    createdAt: new Date("2026-09-01T00:00:00.000Z"),
    creator: { name: "교환 등록 담당자" },
    completer,
    originalShipmentItem: shipmentItem(),
    replacementShipment: null
  };
}

describe("getReplacementData processor names", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getReplacementPolicy.mockResolvedValue({ detectionDays: 120, minimumDeliveryShelfDays: 180 });
    mocks.shipmentItemCount.mockResolvedValue(1); mocks.replacementCount.mockResolvedValue(2); mocks.replacementGroupBy.mockResolvedValue([]);
    mocks.warehouseFindMany.mockResolvedValue([]); mocks.warehouseStockFindMany.mockResolvedValue([]);
    mocks.shipmentItemFindMany.mockResolvedValue([shipmentItem()]);
    mocks.replacementFindMany.mockResolvedValue([
      replacement(null, "PRODUCT_DEFECT"),
      replacement({ name: "교환 완료 담당자" })
    ]);
  });

  it("shows the original shipper for candidates and the latest replacement processor for history", async () => {
    const result = await getReplacementData();

    expect(result.candidates[0]?.processorName).toBe("원출고 담당자");
    expect(result.candidates[0]?.originalShipmentMemo).toBe("냉장 배송 요청\n거래처 확인 필요");
    expect(result.manualCandidates[0]?.processorName).toBe("원출고 담당자");
    expect(result.replacements.map((row) => row.processorName)).toEqual([
      "교환 등록 담당자",
      "교환 완료 담당자"
    ]);
    expect(result.replacements[0]).toEqual(expect.objectContaining({
      originalShipmentItemId: "shipment-item-1",
      orderNo: "ORD-001",
      allergenCode: "R-001",
      shippedQuantity: 3,
      canManageDefect: true
    }));

    const candidateInclude = mocks.shipmentItemFindMany.mock.calls[0]?.[0].include;
    expect(candidateInclude.shipment.include.shipper).toEqual({ select: { name: true } });
    const replacementInclude = mocks.replacementFindMany.mock.calls[0]?.[0].include;
    expect(replacementInclude.creator).toEqual({ select: { name: true } });
    expect(replacementInclude.completer).toEqual({ select: { name: true } });
  });

  it("filters confirmation candidates by actual shipment date while retaining the expiry eligibility threshold", async () => {
    await getReplacementData({ candidateFrom: "2026-12-01", candidateTo: "2026-12-05" });
    const where = mocks.shipmentItemFindMany.mock.calls[0]?.[0].where;
    expect(where.AND).toEqual(expect.arrayContaining([
      expect.objectContaining({ reagentLot: { expirationDate: { lte: expect.any(Date) } } }),
      { shipment: { shipmentDate: { gte: new Date("2026-12-01"), lt: new Date("2026-12-06") } } }
    ]));
  });

  it("shows only the entered memo and a dash for legacy shipments without a memo", async () => {
    const item = shipmentItem();
    mocks.shipmentItemFindMany.mockResolvedValueOnce([
      { ...item, shipment: { ...item.shipment, memo: "수동 LOT 배정 출고" } },
      { ...item, id: "shipment-item-2", shipment: { ...item.shipment, memo: "유통기한 빠른 순 자동 출고" } },
      { ...item, id: "shipment-item-3", shipment: { ...item.shipment, memo: null } },
      { ...item, id: "shipment-item-4", shipment: { ...item.shipment, memo: "수동 LOT 배정 출고 / 메모: 고객 요청\n냉장 배송" } },
      { ...item, id: "shipment-item-5", shipment: { ...item.shipment, memo: "유통기한 빠른 순 자동 출고 / 메모: 납품 확인" } }
    ]);

    const result = await getReplacementData();

    expect(result.candidates.map((candidate) => candidate.originalShipmentMemo)).toEqual(["-", "-", "-", "고객 요청\n냉장 배송", "납품 확인"]);
  });

  it("provides all eligible defect shipment items for searching inside the dialog", async () => {
    const items = Array.from({ length: 26 }, (_, index) => ({ ...shipmentItem(), id: `shipment-item-${index + 1}` }));
    mocks.shipmentItemFindMany.mockResolvedValueOnce([shipmentItem()]).mockResolvedValueOnce(items);

    const result = await getReplacementData();

    expect(result.manualCandidates).toHaveLength(26);
    const manualQuery = mocks.shipmentItemFindMany.mock.calls[1]?.[0];
    expect(manualQuery).not.toHaveProperty("skip");
    expect(manualQuery).not.toHaveProperty("take");
    expect(manualQuery.where).toEqual({ shipment: { status: "SHIPPED", purpose: "ORDER" }, replacementReservedQuantity: { lt: "quantity-field" } });
  });

  it("skips defect registration data for users without access to those dialogs", async () => {
    const result = await getReplacementData({}, false);

    expect(result.manualCandidates).toEqual([]);
    expect(mocks.shipmentItemFindMany).toHaveBeenCalledTimes(1);
  });
});
