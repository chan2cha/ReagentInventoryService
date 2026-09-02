import type { ButtonHTMLAttributes, ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("./actions", () => ({
  updateReceiving: "/receivings/update",
  voidReceiving: "/receivings/void"
}));

vi.mock("../submit-button", () => ({
  SubmitButton: ({
    children,
    pendingLabel: _pendingLabel,
    ...props
  }: ButtonHTMLAttributes<HTMLButtonElement> & {
    children: ReactNode;
    pendingLabel?: string;
  }) => <button type="submit" {...props}>{children}</button>
}));

import { ReceivingManagementDialog } from "./receiving-management-dialog";

const receiving = {
  id: "receiving-1",
  allergenId: "allergen-1",
  allergenCode: "EGG-01",
  allergenName: "난백",
  lotNo: "LOT-EGG-001",
  expirationDate: "2027-07-31",
  receivedDate: "2026-08-15",
  quantity: 10,
  currentWarehouseQuantity: 10,
  warehouse: "FINISHED_GOODS",
  memo: "정상 입고",
  origin: "MANUAL" as const,
  originLabel: "직접 등록",
  status: "ACTIVE" as const,
  statusLabel: "정상" as const,
  creatorName: "관리자",
  createdAt: "2026-08-15",
  cancellationReason: "",
  canEditIdentity: true,
  canEditInventory: true,
  canVoid: true
};

function renderDialog(canCancel = true) {
  return renderToStaticMarkup(
    <ReceivingManagementDialog
      allergens={[{
        id: "allergen-1",
        code: "EGG-01",
        name: "난백",
        category: "식품",
        source: "database"
      }]}
      canCancel={canCancel}
      receiving={receiving}
      warehouses={[{ code: "FINISHED_GOODS", name: "완제품" }]}
    />
  );
}

describe("ReceivingManagementDialog", () => {
  it("places the cancellation button next to save and opens a separate reason dialog", () => {
    const markup = renderDialog();
    const cancelButton = markup.indexOf(">입고 취소</button>");
    const saveButton = markup.indexOf(">수정 저장</button>");

    expect(markup.match(/<dialog/g)).toHaveLength(2);
    expect(cancelButton).toBeGreaterThan(-1);
    expect(cancelButton).toBeLessThan(saveButton);
    expect(markup).toContain("입고를 취소할까요?");
    expect(markup).toContain('name="reason"');
    expect(markup).toMatch(/<input(?=[^>]*name="reason")(?=[^>]*required="")[^>]*>/);
    expect(markup).toContain("입고 취소 진행");
  });

  it("does not render cancellation controls without cancellation permission", () => {
    const markup = renderDialog(false);

    expect(markup.match(/<dialog/g)).toHaveLength(1);
    expect(markup).not.toContain(">입고 취소</button>");
    expect(markup).not.toContain('name="reason"');
    expect(markup).toContain(">수정 저장</button>");
  });
});
