import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  orderCount: vi.fn(),
  orderFindMany: vi.fn(),
  shipmentCount: vi.fn(),
  shipmentFindMany: vi.fn(),
  warehouseFindMany: vi.fn(),
  warehouseStockFindMany: vi.fn()
}));

vi.mock("@/lib/prisma", () => ({
  prisma: {
    order: { count: mocks.orderCount, findMany: mocks.orderFindMany },
    shipment: { count: mocks.shipmentCount, findMany: mocks.shipmentFindMany },
    warehouse: { findMany: mocks.warehouseFindMany },
    warehouseStock: { findMany: mocks.warehouseStockFindMany }
  }
}));

import { getShipmentPageData, shipmentHistorySearchColumnOptions, shipmentHistoryStatusSearchOptions, shipmentOrderSearchColumnOptions, shipmentOrderStatusSearchOptions } from "./shipment-data";

const pendingOrder = {
  id: "order-1",
  orderNo: "ORD-001",
  client: { name: "테스트 병원", managerName: "김담당" },
  creator: { name: "주문 담당자" },
  createdAt: new Date("2026-09-01T00:00:00.000Z"),
  items: [],
  memo: "오전 중 납품 요청\n냉장 보관",
  origin: "MANUAL",
  status: "RECEIVED"
};

describe("getShipmentPageData processor names", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.orderCount.mockResolvedValue(1);
    mocks.shipmentCount.mockResolvedValue(1);
    mocks.warehouseFindMany.mockResolvedValue([]);
    mocks.warehouseStockFindMany.mockResolvedValue([]);
    mocks.orderFindMany.mockResolvedValue([pendingOrder]);
    mocks.shipmentFindMany.mockResolvedValue([{
      id: "shipment-1",
      orderId: "order-1",
      order: { orderNo: "ORD-001", client: { name: "테스트 병원" }, image: null, items: [] },
      shipper: { name: "출고 담당자" },
      shipmentDate: new Date("2026-09-02T00:00:00.000Z"),
      shippedAt: new Date("2026-09-03T01:30:00.000Z"),
      items: [],
      memo: null,
      status: "SHIPPED",
      fulfillmentStatus: "NORMAL",
      shortageReorder: null
    }]);
  });

  it("maps the order creator and shipment shipper to each list", async () => {
    const result = await getShipmentPageData(1, 1, "", "ALL", "", "ALL", "MANUAL");

    expect(result.orders[0]?.processorName).toBe("주문 담당자");
    expect(result.shipmentHistory[0]?.processorName).toBe("출고 담당자");
    expect(result.shipmentHistory[0]?.shipmentDate).toBe("2026-09-02");
    expect(result.shipmentHistory[0]?.registeredAt).toBe("2026.09.03 10:30");
    expect(result.shipmentHistory[0]?.memo).toBe("-");
    expect(result.shipmentHistory[0]?.editableMemo).toBe("");
    expect(mocks.orderFindMany.mock.calls[0]?.[0].include.creator).toEqual({ select: { name: true } });
    expect(mocks.shipmentFindMany.mock.calls[0]?.[0].include.shipper).toEqual({ select: { name: true } });
  });

  it("includes the original order memo in pending shipments and shows a placeholder when empty", async () => {
    mocks.orderCount.mockResolvedValue(2);
    mocks.orderFindMany.mockResolvedValue([pendingOrder, { ...pendingOrder, id: "order-2", memo: null }]);

    const result = await getShipmentPageData(1, 1, "", "ALL", "", "ALL", "MANUAL");

    expect(result.orders.map((order) => order.memo)).toEqual(["오전 중 납품 요청\n냉장 보관", "-"]);
  });

  it("keeps the two selected-column searches independent", async () => {
    await getShipmentPageData(
      1,
      1,
      "주문 담당자",
      "processor",
      "출고 담당자",
      "processor",
      "MANUAL"
    );

    expect(mocks.orderCount).toHaveBeenCalledWith({
      where: expect.objectContaining({
        creator: { is: { name: { contains: "주문 담당자", mode: "insensitive" } } }
      })
    });
    expect(mocks.shipmentCount).toHaveBeenCalledWith({
      where: {
        purpose: "ORDER",
        shipper: { is: { name: { contains: "출고 담당자", mode: "insensitive" } } }
      }
    });
  });

  it("offers status as a search column for both shipment lists", () => {
    expect(shipmentOrderSearchColumnOptions).toContainEqual({ label: "상태", value: "status" });
    expect(shipmentHistorySearchColumnOptions).toContainEqual({ label: "상태", value: "status" });
  });

  it("offers the status choices available in each shipment list", () => {
    expect(shipmentOrderStatusSearchOptions.map(({ value }) => value)).toEqual(["", "접수", "준비중"]);
    expect(shipmentHistoryStatusSearchOptions.map(({ value }) => value)).toEqual(["", "정상 출고", "부분 출고", "취소"]);
  });

  it.each([
    { query: "접수", statuses: ["RECEIVED"] },
    { query: "준비", statuses: ["READY_TO_SHIP"] },
    { query: "취소", statuses: [] },
    { query: "출고완료", statuses: [] },
    { query: "", statuses: ["RECEIVED", "READY_TO_SHIP"] }
  ])("filters pending orders by status $query", async ({ query, statuses }) => {
    await getShipmentPageData(1, 1, query, "status", "", "ALL", "SHORTAGE_REORDER");

    const where = { origin: "SHORTAGE_REORDER", status: { in: statuses } };
    expect(mocks.orderCount).toHaveBeenCalledWith({ where });
    expect(mocks.orderFindMany).toHaveBeenCalledWith(expect.objectContaining({ where }));
    expect(mocks.shipmentCount).toHaveBeenCalledWith({ where: { purpose: "ORDER" } });
  });

  it.each([
    { query: "정상 출고", conditions: [{ status: "SHIPPED", fulfillmentStatus: "NORMAL" }] },
    { query: "부분출고", conditions: [{ status: "SHIPPED", fulfillmentStatus: "PARTIAL" }] },
    { query: "취소", conditions: [{ status: "CANCELLED" }] },
    { query: "출고", conditions: [
      { status: "SHIPPED", fulfillmentStatus: "NORMAL" },
      { status: "SHIPPED", fulfillmentStatus: "PARTIAL" }
    ] },
    { query: "접수", conditions: [] }
  ])("filters shipment history by status $query", async ({ query, conditions }) => {
    await getShipmentPageData(1, 1, "", "ALL", query, "status", "MANUAL");

    const where = { purpose: "ORDER", OR: conditions };
    expect(mocks.shipmentCount).toHaveBeenCalledWith({ where });
    expect(mocks.shipmentFindMany).toHaveBeenCalledWith(expect.objectContaining({ where }));
    expect(mocks.orderCount).toHaveBeenCalledWith({ where: {
      origin: "MANUAL", status: { in: ["RECEIVED", "READY_TO_SHIP"] }
    } });
  });

  it("includes statuses in all-column searches while keeping the pending order constraint", async () => {
    await getShipmentPageData(1, 1, "접수", "ALL", "취소", "ALL", "MANUAL");

    expect(mocks.orderCount).toHaveBeenCalledWith({ where: expect.objectContaining({
      status: { in: ["RECEIVED", "READY_TO_SHIP"] },
      OR: expect.arrayContaining([{ status: { in: ["RECEIVED"] } }])
    }) });
    expect(mocks.shipmentCount).toHaveBeenCalledWith({ where: expect.objectContaining({
      OR: expect.arrayContaining([{ OR: [{ status: "CANCELLED" }] }])
    }) });
  });

  it("applies independent inclusive order and shipment dates", async () => {
    await getShipmentPageData(1, 1, "", "ALL", "", "ALL", "MANUAL", {
      orderFrom: "2026-09-01",
      orderTo: "2026-09-01",
      historyFrom: "2026-09-02",
      historyTo: "2026-09-02"
    });

    expect(mocks.orderCount).toHaveBeenCalledWith({
      where: expect.objectContaining({
        createdAt: {
          gte: new Date("2026-08-31T15:00:00.000Z"),
          lt: new Date("2026-09-01T15:00:00.000Z")
        }
      })
    });
    expect(mocks.shipmentCount).toHaveBeenCalledWith({
      where: expect.objectContaining({
        shipmentDate: {
          gte: new Date("2026-09-02T00:00:00.000Z"),
          lt: new Date("2026-09-03T00:00:00.000Z")
        }
      })
    });
  });
});
