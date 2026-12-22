import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("./actions", () => ({
  cancelShipment: "/shipments/delete",
  updateShipment: "/shipments/update"
}));

import { ShipmentManagementDialog } from "./shipment-management-dialog";

describe("ShipmentManagementDialog", () => {
  it("allows actual date and memo updates and a reversible delete", () => {
    const markup = renderToStaticMarkup(<ShipmentManagementDialog shipment={{
      id: "shipment-1",
      orderId: "order-1",
      orderNo: "ORD-001",
      clientName: "테스트 병원",
      processorName: "출고 담당자",
      shipmentDate: "2026-08-03",
      registeredAt: "2026.08.04 09:30",
      itemSummary: "R-001 2",
      itemDetails: Array.from({ length: 8 }, (_, index) => ({
        code: `R-${String(index + 1).padStart(3, "0")} · LOT-${index + 1} · 완제품`,
        quantity: 2
      })),
      memo: "긴급 출고",
      editableMemo: "긴급 출고",
      orderImage: { fileName: "주문서.png", byteSize: 2048 },
      status: "정상 출고",
      canEdit: true,
      canCancel: true,
      source: "database"
    }} today="2026-08-04" />);

    expect(markup).toContain("출고 수정 및 삭제");
    expect(markup).toContain("수정 저장");
    expect(markup).toContain('name="shipmentDate"');
    expect(markup).toContain('max="2026-08-04"');
    expect(markup).toContain('value="2026-08-03"');
    expect(markup).toContain("전산 등록일시");
    expect(markup).toContain("2026.08.04 09:30");
    expect(markup).toContain("출고 삭제");
    expect(markup).toContain("긴급 출고");
    expect(markup).toContain("원주문과 출고 품목을 확인한 후 정정할 수 있습니다.");
    expect(markup).toContain("주문 첨부 이미지");
    expect(markup).toContain("주문서.png");
    expect(markup).toContain('href="/api/orders/order-1/image"');
    expect(markup).toContain("품목 8종");
    expect(markup).toContain("더보기");
  });

  it("keeps editing available while explaining a blocked delete", () => {
    const markup = renderToStaticMarkup(<ShipmentManagementDialog shipment={{
      id: "shipment-1",
      orderId: "order-1",
      orderNo: "ORD-001",
      clientName: "테스트 병원",
      processorName: "출고 담당자",
      shipmentDate: "2026-08-03",
      registeredAt: "2026.08.04 09:30",
      itemSummary: "R-001 2",
      itemDetails: [{ code: "R-001", quantity: 2 }],
      memo: "-",
      editableMemo: "",
      orderImage: null,
      status: "부분 출고",
      canEdit: true,
      canCancel: false,
      correctionBlockedReason: "부족분 출고를 먼저 취소한 후 품목을 수정하세요.",
      cancellationBlockedReason: "부족분 출고 취소 후 삭제할 수 있습니다.",
      source: "database"
    }} today="2026-08-04" />);

    expect(markup).toContain("수정 저장");
    expect(markup).not.toContain("출고 삭제</span>");
    expect(markup).toContain("부족분 출고 취소 후 삭제할 수 있습니다.");
    expect(markup).toContain("부족분 출고를 먼저 취소한 후 품목을 수정하세요.");
  });

  it("renders product, LOT and quantity fields for a correctable shipment", () => {
    const markup = renderToStaticMarkup(<ShipmentManagementDialog shipment={{
      id: "shipment-1", orderId: "order-1", orderNo: "ORD-001", clientName: "테스트 병원", processorName: "담당자",
      shipmentDate: "2026-08-03", registeredAt: "2026.08.04 09:30", itemSummary: "R-001 2", itemDetails: [{ code: "R-001", quantity: 2 }],
      memo: "-", editableMemo: "", orderImage: null, status: "정상 출고", canEdit: true, canCancel: true, source: "database",
      correctionData: {
        snapshot: "original",
        orderItems: [{ id: "item-1", allergenId: "reagent-1", code: "R-001", name: "시약", quantity: 2 }],
        allocations: [{ id: "shipment-item-1", orderItemId: "item-1", stockId: "lot-1:FINISHED_GOODS", quantity: 2 }],
        stocks: [{ id: "lot-1:FINISHED_GOODS", allergenId: "reagent-1", lotId: "lot-1", lotNo: "LOT-1", warehouse: "FINISHED_GOODS", warehouseName: "완제품", quantity: 5, receivedDate: "2026-08-01", expirationDate: "2027-01-01", selectable: true }]
      }
    }} today="2026-08-04" />);
    expect(markup).toContain('name="shipmentItemsSnapshot"');
    expect(markup).toContain('name="correctionOrderItemId"');
    expect(markup).toContain('name="correctionStockId"');
    expect(markup).toContain('name="correctionQuantity"');
    expect(markup).toContain("LOT-1 · 완제품");
  });
});
