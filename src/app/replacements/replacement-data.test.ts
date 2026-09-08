import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  shipmentItemFindMany: vi.fn(),
  replacementFindMany: vi.fn(),
  getReplacementPolicy: vi.fn()
}));

vi.mock("@/lib/prisma", () => ({
  prisma: {
    shipmentItem: { findMany: mocks.shipmentItemFindMany },
    replacement: { findMany: mocks.replacementFindMany }
  }
}));

vi.mock("@/services/replacement-service", () => ({
  getReplacementPolicy: mocks.getReplacementPolicy
}));

import { getReplacementData } from "./replacement-data";

function shipmentItem() {
  return {
    id: "shipment-item-1",
    quantity: 3,
    shipment: {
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
    mocks.shipmentItemFindMany.mockResolvedValue([shipmentItem()]);
    mocks.replacementFindMany.mockResolvedValue([
      replacement(null, "PRODUCT_DEFECT"),
      replacement({ name: "교환 완료 담당자" })
    ]);
  });

  it("shows the original shipper for candidates and the latest replacement processor for history", async () => {
    const result = await getReplacementData();

    expect(result.candidates[0]?.processorName).toBe("원출고 담당자");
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
});
