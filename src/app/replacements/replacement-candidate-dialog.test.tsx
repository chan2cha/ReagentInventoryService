import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("./actions", () => ({ confirmProactiveReplacement: "/confirm", excludeProactiveReplacement: "/exclude" }));
vi.mock("../submit-button", () => ({
  SubmitButton: ({ children, confirmMessage }: { children: React.ReactNode; confirmMessage: string }) =>
    <button type="submit" data-confirm={confirmMessage}>{children}</button>
}));

import { ReplacementCandidateActions } from "./replacement-candidate-dialog";

describe("ReplacementCandidateActions", () => {
  it("keeps both quantity and reason forms inside dialogs with the remaining quantity as the limit", () => {
    const markup = renderToStaticMarkup(<ReplacementCandidateActions row={{
      id: "item-1", clientName: "테스트 병원", orderNo: "ORD-1", allergenId: "allergen-1", allergenCode: "EGG", allergenName: "난백",
      lotNo: "LOT-1", expirationDate: "2026-12-31", shipmentDate: "2026-12-01", daysRemaining: 10, shippedQuantity: 10, remainingQuantity: 7, originalShipmentMemo: "-", processorName: "담당자"
    }} />);
    expect(markup.match(/aria-haspopup="dialog"/g)).toHaveLength(2);
    expect(markup).not.toContain("inline-cancel-form");
    expect(markup.match(/<dialog[\s\S]*?<\/dialog>/g)).toHaveLength(2);
    expect(markup.match(/name="quantity"/g)).toHaveLength(2);
    expect(markup.match(/name="reason"/g)).toHaveLength(2);
    expect(markup.match(/max="7"/g)).toHaveLength(2);
    expect(markup).toContain("난백 (제조번호 LOT-1) 7개를 교환 확정하시겠습니까?");
    expect(markup).toContain("난백 (제조번호 LOT-1) 7개를 교환 대상에서 제외하시겠습니까?");
    expect(markup).toContain("입력한 수량만 교환 확인 대상에서 제외됩니다.");
  });
});
