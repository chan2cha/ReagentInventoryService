import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { ShipmentOrderRow } from "./shipment-data";
import { ALL_SHIPMENT_WAREHOUSES } from "@/domain/warehouse";
import { filterSearchableOptions } from "../searchable-select";

vi.mock("./actions", () => ({ confirmShipment: "/shipments/confirm" }));

import {
  allocationItemsForShipmentDate,
  prioritizeShipmentLot,
  shipmentPreflightError,
  shipmentWarehouseOptions,
  ShipmentAllocationDialog
} from "./shipment-allocation-dialog";

const lots = [
  {
    id: "lot-shared:FINISHED_GOODS",
    lotId: "lot-shared",
    lotNo: "LOT-SHARED",
    warehouse: "FINISHED_GOODS",
    warehouseName: "완제품",
    receivedDate: "2026-07-01",
    expirationDate: "2026-08-01",
    currentQuantity: 3,
    recommendedQuantity: 3
  },
  {
    id: "lot-shared:SAMPLE",
    lotId: "lot-shared",
    lotNo: "LOT-SHARED",
    warehouse: "SAMPLE",
    warehouseName: "검체",
    receivedDate: "2026-07-15",
    expirationDate: "2026-09-01",
    currentQuantity: 10,
    recommendedQuantity: 2
  }
];

describe("ShipmentAllocationDialog", () => {
  it("reallocates the order from a user-selected LOT first", () => {
    expect(prioritizeShipmentLot(lots, 5, "lot-shared:SAMPLE")).toEqual({
      "lot-shared:SAMPLE": 5,
      "lot-shared:FINISHED_GOODS": 0
    });
  });

  it("keeps splitting across other LOTs when the preferred LOT is insufficient", () => {
    expect(prioritizeShipmentLot(lots, 5, "lot-shared:FINISHED_GOODS")).toEqual({
      "lot-shared:FINISHED_GOODS": 3,
      "lot-shared:SAMPLE": 2
    });
  });

  it("renders an explicit LOT-change action and editable quantities", () => {
    const order: ShipmentOrderRow = {
      id: "order-1",
      orderNo: "ORD-20260729-001",
      clientName: "테스트 병원",
      clientManager: "김담당",
      processorName: "주문 담당자",
      orderDate: "2026-07-29",
      items: "EGG-01 5",
      itemDetails: [{ code: "EGG-01", quantity: 5 }],
      memo: "-",
      origin: "신규주문",
      status: "접수",
      source: "database",
      allocationItems: [{
        id: "item-1",
        code: "EGG-01",
        name: "난백",
        quantity: 5,
        availableQuantity: 13,
        lots
      }]
    };

    const markup = renderToStaticMarkup(<ShipmentAllocationDialog order={order} today="2026-07-29" />);

    expect(markup).toContain("이 제조번호 선택");
    expect(markup).toContain("완제품");
    expect(markup).toContain("검체");
    expect(markup.indexOf("<th>창고</th>")).toBeLessThan(markup.indexOf("<th>입고일자</th>"));
    expect(markup.indexOf("<th>입고일자</th>")).toBeLessThan(markup.indexOf("<th>유통기한</th>"));
    expect(markup).toContain("2026-07-01");
    expect(markup).toContain("2026-07-15");
    expect(markup).toContain("추천안 복원");
    expect(markup).toContain("배정 5개 · 배정 완료");
    expect(markup).toContain('name="lotId"');
    expect(markup).toContain('name="warehouse"');
    expect(markup).toContain("출고 창고");
    expect(markup).toContain('name="shipmentItemWarehouse"');
    const itemHeader = markup.match(/<section class="allocation-item"><header>(.*?)<\/header>/)?.[1];
    expect(itemHeader).toContain('class="shipment-warehouse-field"');
    expect(itemHeader).toContain('name="shipmentItemWarehouse"');
    expect(itemHeader).toMatch(/<label[^>]*>출고 창고<\/label>/);
    expect(itemHeader).toContain('aria-label="EGG-01 출고 창고"');
    expect(markup).toContain('name="shipmentItemId"');
    expect(markup).toContain('name="allocationItemId"');
    expect(markup).toContain(`value="${ALL_SHIPMENT_WAREHOUSES}"`);
    expect(markup).toContain('name="quantity"');
    expect(markup).toContain('name="shipmentMemo"');
    expect(markup).toContain('name="shipmentDate"');
    expect(markup).toContain('max="2026-07-29"');
    expect(markup).toContain('value="2026-07-29"');
    expect(markup).toContain('maxLength="500"');
    expect(markup).toContain("선택 입력 · 최대 500자");
    expect(markup).toContain('aria-required="false"');
    expect(markup).toContain("LOT 변경 사유나 출고 시 참고사항");
  });

  it("requires a shipment memo when the recommended allocation is partial", () => {
    const partialLots = lots.map((lot, index) => ({
      ...lot,
      currentQuantity: index === 0 ? 3 : 0,
      recommendedQuantity: index === 0 ? 3 : 0
    }));
    const order: ShipmentOrderRow = {
      id: "order-partial",
      orderNo: "ORD-20260729-002",
      clientName: "테스트 병원",
      clientManager: "김담당",
      processorName: "주문 담당자",
      orderDate: "2026-07-29",
      items: "EGG-01 5",
      itemDetails: [{ code: "EGG-01", quantity: 5 }],
      memo: "-",
      origin: "신규주문",
      status: "접수",
      source: "database",
      allocationItems: [{
        id: "item-partial",
        code: "EGG-01",
        name: "난백",
        quantity: 5,
        availableQuantity: 3,
        lots: partialLots
      }]
    };

    const markup = renderToStaticMarkup(<ShipmentAllocationDialog order={order} today="2026-07-29" />);

    expect(markup).toContain("부분 출고 시 필수 · 최대 500자");
    expect(markup).toContain('aria-required="true"');
  });

  it("recommends only LOTs valid on the selected actual shipment date", () => {
    const item = { id: "item-1", code: "EGG-01", name: "난백", quantity: 5, availableQuantity: 13, lots };
    const [beforeSecondReceipt] = allocationItemsForShipmentDate([item], "2026-07-14");
    const [afterFirstExpiry] = allocationItemsForShipmentDate([item], "2026-08-02");

    expect(beforeSecondReceipt.availableQuantity).toBe(3);
    expect(beforeSecondReceipt.lots.map(({ id, recommendedQuantity }) => ({ id, recommendedQuantity }))).toEqual([
      { id: "lot-shared:FINISHED_GOODS", recommendedQuantity: 3 }
    ]);
    expect(afterFirstExpiry.availableQuantity).toBe(10);
    expect(afterFirstExpiry.lots.map(({ id, recommendedQuantity }) => ({ id, recommendedQuantity }))).toEqual([
      { id: "lot-shared:SAMPLE", recommendedQuantity: 5 }
    ]);
  });

  it("searches warehouse names and codes without duplicating warehouses across items", () => {
    const item = { id: "item-1", code: "EGG-01", name: "난백", quantity: 5, availableQuantity: 13, lots };
    const options = shipmentWarehouseOptions([item, { ...item, id: "item-2" }]);

    expect(options.map(({ id }) => id)).toEqual([ALL_SHIPMENT_WAREHOUSES, "SAMPLE", "FINISHED_GOODS"]);
    expect(filterSearchableOptions(options, "검체").map(({ id }) => id)).toEqual(["SAMPLE"]);
    expect(filterSearchableOptions(options, "finished_goods").map(({ id }) => id)).toEqual(["FINISHED_GOODS"]);
  });

  it("restricts the allocation to the selected warehouse even when another warehouse has stock", () => {
    const item = { id: "item-1", code: "EGG-01", name: "난백", quantity: 5, availableQuantity: 13, lots };
    const [finishedGoods] = allocationItemsForShipmentDate([item], "2026-07-29", { [item.id]: "FINISHED_GOODS" });
    const [sample] = allocationItemsForShipmentDate([item], "2026-07-29", { [item.id]: "SAMPLE" });

    expect(finishedGoods.availableQuantity).toBe(3);
    expect(finishedGoods.lots.map(({ warehouse, recommendedQuantity }) => ({ warehouse, recommendedQuantity }))).toEqual([
      { warehouse: "FINISHED_GOODS", recommendedQuantity: 3 }
    ]);
    expect(sample.availableQuantity).toBe(10);
    expect(sample.lots.map(({ warehouse, recommendedQuantity }) => ({ warehouse, recommendedQuantity }))).toEqual([
      { warehouse: "SAMPLE", recommendedQuantity: 5 }
    ]);
    expect(shipmentPreflightError([finishedGoods], { "item-1": 3 }, "")).toContain("부분 출고");
  });

  it("allocates each ordered item from its independently selected warehouse", () => {
    const items = [
      { id: "egg", code: "EGG-01", name: "난백", quantity: 3, availableQuantity: 13, lots },
      { id: "milk", code: "MILK-01", name: "우유", quantity: 4, availableQuantity: 13, lots }
    ];
    const [egg, milk] = allocationItemsForShipmentDate(items, "2026-07-29", { egg: "FINISHED_GOODS", milk: "SAMPLE" });

    expect(egg.lots.map(({ warehouse, recommendedQuantity }) => ({ warehouse, recommendedQuantity }))).toEqual([
      { warehouse: "FINISHED_GOODS", recommendedQuantity: 3 }
    ]);
    expect(milk.lots.map(({ warehouse, recommendedQuantity }) => ({ warehouse, recommendedQuantity }))).toEqual([
      { warehouse: "SAMPLE", recommendedQuantity: 4 }
    ]);
    expect(shipmentPreflightError([egg, milk], { egg: 3, milk: 4 }, "")).toBeNull();
  });

  it("reports client-known shipment errors before submission", () => {
    const item = {
      id: "item-1",
      code: "EGG-01",
      name: "난백",
      quantity: 5,
      availableQuantity: 5,
      lots
    };

    expect(shipmentPreflightError([item], { "item-1": 0 }, "")).toBe(
      "출고할 수량을 1개 이상 배정하세요."
    );
    expect(shipmentPreflightError([item], { "item-1": 6 }, "")).toBe(
      "EGG-01 시약은 주문 수량 5개를 초과해 출고할 수 없습니다."
    );
    expect(shipmentPreflightError([item], { "item-1": 3 }, "   ")).toBe(
      "부분 출고 시에는 출고 메모를 반드시 입력하세요."
    );
    expect(shipmentPreflightError([item], { "item-1": 5 }, "")).toBeNull();
  });
});
