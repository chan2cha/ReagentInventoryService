import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { ReplacementHistoryRow } from "./replacement-data";

vi.mock("./actions", () => ({
  cancelReplacement: "/replacements/cancel", shipProactiveReplacement: "/replacements/ship",
  updateCompletedReplacement: "/replacements/update", updateDefectReplacement: "/replacements/confirm"
}));
vi.mock("../shipments/actions", () => ({ confirmShipment: "/shipments/confirm" }));
vi.mock("../submit-button", () => ({ SubmitButton: ({ children, disabled }: { children: React.ReactNode; disabled?: boolean }) => <button disabled={disabled}>{children}</button> }));

import { ReplacementManagementDialog, ReplacementShipmentDialog } from "./replacement-shipment-dialog";

const row = {
  id: "replacement-1", replacementNo: "REP-1", clientName: "테스트 거래처", originalShipmentItemId: "item-1",
  allergenId: "allergen-1", allergenCode: "EGG", allergenName: "난백", shipmentDate: "2026-12-01",
  originalLotNo: "ORIGINAL", origin: "PRODUCT_DEFECT", status: "CONFIRMED", quantity: 2,
  lots: [
    { id: "old:FG", lotId: "old", lotNo: "만료제조번호", warehouse: "FG", warehouseName: "완제품", receivedDate: "2026-11-01", expirationDate: "2026-12-20", currentQuantity: 5, recommendedQuantity: 0 },
    { id: "valid:FG", lotId: "valid", lotNo: "유효제조번호", warehouse: "FG", warehouseName: "완제품", receivedDate: "2026-11-01", expirationDate: "2027-12-31", currentQuantity: 3, recommendedQuantity: 0 }
  ]
} as ReplacementHistoryRow;

describe("replacement shipment management", () => {
  it("uses the shared warehouse and LOT editor with actual date and valid stock", () => {
    const html = renderToStaticMarkup(<ReplacementShipmentDialog row={row} today="2026-12-21" minimumShelfLifeDays={180} />);
    expect(html).toContain("출고 창고");
    expect(html).toContain("실제 출고일");
    expect(html).toContain("유효제조번호");
    expect(html).not.toContain("만료제조번호");
    expect(html).toContain('name="returnNote"');
  });

  it("exposes completed shipment correction and cancellation when management is enabled", () => {
    const completed = { ...row, status: "COMPLETED" as const, replacementDate: "2026-12-21", completedAt: "2026.12.21 14:00", replacementLots: "유효제조번호 2개", correctionData: {
      snapshot: "snapshot", orderItems: [{ id: "item-1", allergenId: "allergen-1", code: "EGG", name: "난백", quantity: 2 }], stocks: [], allocations: []
    } };
    const editable = renderToStaticMarkup(<ReplacementManagementDialog row={completed} today="2026-12-21" minimumShelfLifeDays={180} canCancel />);
    const metadataOnly = renderToStaticMarkup(<ReplacementManagementDialog row={completed} today="2026-12-21" minimumShelfLifeDays={180} canCancel={false} />);
    expect(editable).toContain("교환 출고 품목 정정");
    expect(editable).toContain('name="shipmentItemsSnapshot"');
    expect(editable).toContain("교환 취소 사유");
    expect(metadataOnly).not.toContain('name="shipmentItemsSnapshot"');
    expect(metadataOnly).toContain("회수·폐기 처리일");
  });
});
