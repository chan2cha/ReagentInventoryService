import type { ButtonHTMLAttributes, ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("./actions", () => ({
  deleteDefectReplacement: "/replacements/defect/delete",
  updateDefectReplacement: "/replacements/defect/update"
}));
vi.mock("../submit-button", () => ({
  SubmitButton: ({
    children,
    confirmMessage: _confirmMessage,
    pendingLabel: _pendingLabel,
    ...props
  }: ButtonHTMLAttributes<HTMLButtonElement> & {
    children: ReactNode;
    confirmMessage?: string;
    pendingLabel?: string;
  }) => <button type="submit" {...props}>{children}</button>
}));

import { DefectReplacementManagementDialog } from "./defect-replacement-management-dialog";

describe("DefectReplacementManagementDialog", () => {
  it("provides update and reason-confirmed delete controls for a defect replacement", () => {
    const markup = renderToStaticMarkup(<DefectReplacementManagementDialog
      candidates={[]}
      replacement={{
        id: "replacement-1",
        replacementNo: "REP-001",
        originalShipmentItemId: "shipment-item-1",
        clientName: "테스트 병원",
        orderNo: "ORD-001",
        allergenCode: "EGG-01",
        allergenName: "계란",
        originalLotNo: "LOT-001",
        shippedQuantity: 3,
        quantity: 2,
        reason: "포장 파손"
      }}
    />);

    expect(markup).toContain("제품 하자 교환 수정 및 삭제");
    expect(markup).toContain('name="replacementId" value="replacement-1"');
    expect(markup).toContain('name="shipmentItemId" value="shipment-item-1"');
    expect(markup).toContain('name="quantity"');
    expect(markup).toContain('max="3"');
    expect(markup).toContain('name="reason"');
    expect(markup).toContain('name="deleteReason"');
    expect(markup).toContain("수정 저장");
    expect(markup).toContain("삭제");
  });
});
