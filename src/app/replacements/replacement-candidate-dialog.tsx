"use client";

import { useState } from "react";
import { DialogFrame } from "../dialog-frame";
import { SubmitButton } from "../submit-button";
import { confirmProactiveReplacement, excludeProactiveReplacement } from "./actions";
import type { getReplacementData } from "./replacement-data";

type Candidate = Awaited<ReturnType<typeof getReplacementData>>["candidates"][number];

function ReplacementCandidateDialog({ row, exclude = false }: { row: Candidate; exclude?: boolean }) {
  const label = exclude ? "교환 제외" : "교환 확정";
  const [quantity, setQuantity] = useState(String(row.remainingQuantity));
  return <DialogFrame
    className="replacement-defect-dialog"
    eyebrow="REPLACEMENT REVIEW"
    showPlus={false}
    subtitle={<span>{row.clientName} · {row.orderNo}</span>}
    title={label}
    triggerClassName={exclude ? "table-action danger" : "table-action"}
    triggerLabel={exclude ? "제외" : label}
  >
    <form action={exclude ? excludeProactiveReplacement : confirmProactiveReplacement} className="entry-form compact-entry-form">
      <input name="shipmentItemId" type="hidden" value={row.id} />
      <div className="management-readonly-field">
        <strong>{row.allergenCode} · {row.allergenName}</strong>
        <span>제조번호 {row.lotNo}</span>
        <small>실제 출고일 {row.shipmentDate} · 유통기한 {row.expirationDate}</small>
        <small>원출고 {row.shippedQuantity}개 · 교환 확인 가능 {row.remainingQuantity}개</small>
      </div>
      <label>
        <span>{exclude ? "제외 수량" : "교환 수량"}</span>
        <input name="quantity" type="number" min={1} max={row.remainingQuantity} step={1} value={quantity}
          onChange={event => setQuantity(event.target.value)} required />
      </label>
      <label>
        <span>{label} 사유</span>
        <textarea name="reason" rows={3} maxLength={500} placeholder={exclude ? "예: 거래처에서 일부 또는 전량 사용 완료" : "예: 거래처 잔량 확인 후 교환 요청"} required />
      </label>
      <p className="replacement-defect-dialog-note">{exclude ? "입력한 수량만 교환 확인 대상에서 제외됩니다. 남은 수량은 계속 확인할 수 있습니다." : "확정한 수량은 교환 출고 대기로 등록됩니다. 실제 출고 단계에서 재고가 차감됩니다."}</p>
      <div className="form-actions">
        <button className="secondary-button" data-dialog-close type="button">닫기</button>
        <SubmitButton className={exclude ? "primary-button danger" : "primary-button"} pendingLabel="처리 중..."
          confirmMessage={`${row.clientName} · ${row.allergenName} (제조번호 ${row.lotNo}) ${quantity}개를 ${exclude ? "교환 대상에서 제외" : "교환 확정"}하시겠습니까?`}>{label}</SubmitButton>
      </div>
    </form>
  </DialogFrame>;
}

export function ReplacementCandidateActions({ row }: { row: Candidate }) {
  return <div className="table-actions">
    <ReplacementCandidateDialog key={`confirm-${row.remainingQuantity}`} row={row} />
    <ReplacementCandidateDialog key={`exclude-${row.remainingQuantity}`} row={row} exclude />
  </div>;
}
