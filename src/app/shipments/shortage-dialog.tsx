"use client";

import { useState } from "react";
import { DialogFrame } from "../dialog-frame";
import { SubmitButton } from "../submit-button";
import type { ShipmentOrderRow } from "./shipment-data";
import { manageShortage } from "./actions";

export function ShortageDialog({ order, admin }: { order: ShipmentOrderRow; admin: boolean }) {
  const details = order.shortage;
  const [values, setValues] = useState(() => details?.lines.map(line => String(line.current)) ?? []);
  const [reason, setReason] = useState("");
  if (!details) return null;
  const restore = order.status === "취소";
  const lines = details.lines;
  const cancel = !restore && values.every(value => value !== "" && Number(value) === 0);
  const changes = lines.flatMap((line, index) => {
    const before = restore ? 0 : line.current;
    const after = Number(values[index]);
    return before === after ? [] : [`${line.code} ${before}개 → ${after}개`];
  });
  const action = restore ? "복원" : cancel ? "전체 취소" : "수정";
  return <DialogFrame className="order-management-dialog shortage-dialog" eyebrow="SHIPMENT"
    onClose={() => {
      setValues(lines.map(line => String(line.current)));
      setReason("");
    }}
    title={restore ? "출고예정 복원" : "출고예정 관리"} showPlus={false}
    triggerClassName="table-action secondary" triggerLabel={restore ? "복원" : "관리"}
    subtitle={<span>{order.clientName} · {order.orderNo}</span>}>
    <form action={manageShortage} className="entry-form compact-entry-form">
      <input type="hidden" name="orderId" value={order.id} />
      <input type="hidden" name="revision" value={order.shortageRevision} />
      <input type="hidden" name="mode" value={restore ? "restore" : cancel ? "cancel" : "edit"} />
      <div className="shortage-info">
        <strong>원주문 {details.parentNo} · 출고일 {details.date}</strong>
        <span>{restore ? "취소 직전 수량으로 복원됩니다." : "0개로 설정하면 품목이 취소됩니다."}</span>
        {details.reason && <span className="shortage-reason">최근 사유 · {details.reason}</span>}
      </div>
      <div className="shortage-lines">
      <div className="shortage-line shortage-heading" aria-hidden="true">
        <span>시약 코드 · 시약명</span>
        <span>{restore ? "복원 수량" : "변경 수량"}</span>
      </div>
      {lines.map((line, index) => <div className="shortage-line" key={line.allergenId}>
        <input type="hidden" name="allergenId" value={line.allergenId} />
        <span className="stacked">
          <strong>{line.code} · {line.name}</strong>
          <small>주문 {line.ordered} · 출고 {line.shipped} · {restore ? "취소 직전" : "예정"} {line.current} · 최대 {line.limit}</small>
        </span>
          <input type="number" name="quantity" aria-label={line.code + (restore ? " 복원 수량" : " 변경 수량")} min={0} max={line.limit} required
            readOnly={restore || (!admin && line.current === 0)} value={values[index]}
            onChange={event => setValues(values.map((value, i) => i === index ? event.target.value : value))} />
        {!restore && (line.current > 0 || admin) && <button type="button" className="table-action secondary"
          onClick={() => setValues(values.map((value, i) => i === index ? String(Number(value) ? 0 : line.current || line.limit) : value))}>
          {Number(values[index]) ? "제외" : "복구"}
        </button>}
      </div>)}
      </div>
      <label className="shortage-input">{action} 사유<input name="reason" required value={reason} onChange={event => setReason(event.target.value)}
        maxLength={500} placeholder="처리 사유를 입력하세요" /></label>
      <div className="form-actions">
        {!restore && !cancel && <button className="table-action danger" type="button"
          onClick={() => setValues(lines.map(() => "0"))}>전체 수량 취소</button>}
        <button className="secondary-button" type="button" data-dialog-close>닫기</button>
        <SubmitButton className={cancel ? "primary-button danger" : "primary-button"} disabled={!changes.length || !reason.trim()}
          confirmMessage={`${order.clientName} · ${order.orderNo} 출고예정을 ${action}하시겠습니까? ${changes.join(", ")}`}>
          {restore ? "복원" : cancel ? "전체 취소 확정" : "수정 저장"}
        </SubmitButton>
      </div>
    </form>
  </DialogFrame>;
}
