"use client";

import { useState } from "react";
import { DialogFrame } from "../dialog-frame";
import { SubmitButton } from "../submit-button";
import { AllocationItemEditor, allocationItemsForShipmentDate } from "../shipments/shipment-allocation-dialog";
import { ALL_SHIPMENT_WAREHOUSES } from "@/domain/warehouse";
import { addDateOnlyDays } from "@/lib/date";
import { cancelReplacement, shipProactiveReplacement, updateCompletedReplacement, updateDefectReplacement } from "./actions";
import type { ReplacementHistoryRow } from "./replacement-data";
import { ShipmentCorrectionEditor } from "../shipments/shipment-correction-editor";

export const returnOptions = [
  { value: "NOT_COLLECTED", label: "미회수" },
  { value: "COLLECTED_PENDING_DISPOSAL", label: "회수 · 폐기 대기" },
  { value: "COLLECTED_DISPOSED", label: "회수 후 폐기" },
  { value: "CLIENT_DISPOSED", label: "거래처 현장 폐기" }
] as const;

function ReturnFields({ today, min, row }: { today: string; min: string; row?: ReplacementHistoryRow }) {
  const [disposition, setDisposition] = useState(row?.disposition ?? "NOT_COLLECTED");
  return <>
    <label><span>기존품 회수·폐기 상태</span><select name="disposition" value={disposition} onChange={(event) => setDisposition(event.target.value as typeof disposition)}>
      {returnOptions.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
    </select></label>
    <label><span>회수·폐기 처리일</span><input type="date" name="returnDate" min={min} max={today} defaultValue={row ? row.returnDate : today} disabled={disposition === "NOT_COLLECTED"} required={disposition !== "NOT_COLLECTED" && (!row || row.disposition !== disposition || Boolean(row.returnDate))} /></label>
    <label className="wide"><span>회수·폐기 메모</span><textarea name="returnNote" rows={2} maxLength={500} defaultValue={row?.returnNote ?? ""} /></label>
  </>;
}

export function ReplacementShipmentDialog({ row, today, minimumShelfLifeDays }: { row: ReplacementHistoryRow; today: string; minimumShelfLifeDays: number }) {
  const [date, setDate] = useState(today);
  const [warehouse, setWarehouse] = useState(ALL_SHIPMENT_WAREHOUSES);
  function getItem(dateKey: string) {
    const minimum = addDateOnlyDays(dateKey || today, row.origin === "EXPIRY" ? minimumShelfLifeDays : 0).toISOString().slice(0, 10);
    return { id: row.id, code: row.allergenCode, name: row.allergenName, quantity: row.quantity, availableQuantity: 0, lots: row.lots.filter((lot) => lot.expirationDate >= minimum) };
  }
  const item = getItem(date);
  const recommended = (dateKey: string, warehouseCode: string) => allocationItemsForShipmentDate([getItem(dateKey)], dateKey, { [row.id]: warehouseCode })[0].lots.reduce((sum, lot) => sum + lot.recommendedQuantity, 0);
  const [allocated, setAllocated] = useState(() => recommended(today, ALL_SHIPMENT_WAREHOUSES));
  return <DialogFrame className="shipment-allocation-dialog" eyebrow="REPLACEMENT SHIPMENT" showPlus={false} subtitle={<span>{row.replacementNo} · {row.clientName}</span>} title="교환 출고 LOT 배정" triggerClassName="table-action" triggerLabel="교환 출고">
    <form action={shipProactiveReplacement} className="shipment-allocation-form">
      <input type="hidden" name="replacementId" value={row.id} />
      <div className="shipment-allocation-workspace">
        <p className="allocation-intro">원 제조번호 {row.originalLotNo} · 교환 확정 {row.quantity}개 · {row.origin === "EXPIRY" ? "최소 잔여 유통기한 " + minimumShelfLifeDays + "일" : "출고일 기준 유효한 재고"}</p>
        <label className="shipment-date-field"><span>실제 출고일 <small>일자에 맞춰 배정안이 변경됩니다.</small></span><input name="shipmentDate" type="date" min={row.shipmentDate} max={today} value={date} required onChange={(event) => { const next = event.target.value; setDate(next); setAllocated(recommended(next, warehouse)); }} /></label>
        <AllocationItemEditor sourceItem={item} shipmentDate={date} warehouse={warehouse} key={date} onWarehouseChange={(next, quantity) => { setWarehouse(next); setAllocated(quantity); }} onAllocatedQuantityChange={setAllocated} />
        <div className="entry-form compact-entry-form"><ReturnFields min={row.shipmentDate} today={today} /><label className="wide"><span>출고 메모</span><textarea name="memo" maxLength={500} rows={3} /></label></div>
      </div>
      <div className="allocation-actions"><button className="secondary-button" data-dialog-close type="button">취소</button><SubmitButton className="primary-button" disabled={allocated !== row.quantity} pendingLabel="출고 중..." confirmMessage="선택한 제조번호와 창고의 재고를 차감하고 교환 출고를 완료하시겠습니까?">교환 출고 확정</SubmitButton></div>
    </form>
  </DialogFrame>;
}

export function ReplacementManagementDialog({ row, today, canCancel, minimumShelfLifeDays }: { row: ReplacementHistoryRow; today: string; canCancel: boolean; minimumShelfLifeDays: number }) {
  const [date, setDate] = useState(row.replacementDate);
  return <DialogFrame className={"shipment-management-dialog" + (canCancel && row.correctionData ? " shipment-correction-dialog" : "")} eyebrow="REPLACEMENT MANAGEMENT" showPlus={false} subtitle={<span>{row.replacementNo} · {row.clientName}</span>} title="교환 관리" triggerClassName="table-action secondary" triggerLabel="관리">
    <div className="management-dialog-body">
      {row.status === "CONFIRMED" && canCancel ? <form action={updateDefectReplacement} className="entry-form compact-entry-form">
        <input type="hidden" name="replacementId" value={row.id} /><input type="hidden" name="shipmentItemId" value={row.originalShipmentItemId} />
        <div className="management-readonly-field"><strong>원출고 품목</strong><span>{row.allergenCode} · {row.originalLotNo}</span></div>
        <label>확정 수량<input name="quantity" type="number" min={1} max={row.remainingQuantity + row.quantity} defaultValue={row.quantity} required /></label>
        <label className="wide">교환 사유<textarea name="reason" maxLength={500} defaultValue={row.reason ?? ""} required={row.origin === "PRODUCT_DEFECT"} /></label>
        <div className="form-actions"><button className="secondary-button" type="button" data-dialog-close>닫기</button><SubmitButton className="primary-button"
          confirmMessage={`${row.replacementNo} 교환 내역을 수정하시겠습니까?`}>수정 저장</SubmitButton></div>
      </form> : row.status === "COMPLETED" ? <form action={updateCompletedReplacement} className="entry-form compact-entry-form">
        <input type="hidden" name="replacementId" value={row.id} />
        <label>실제 교환 출고일<input name="shipmentDate" type="date" min={row.shipmentDate} max={today} required value={date} onChange={(event) => setDate(event.target.value)} /></label>
        <div className="management-readonly-field"><strong>전산 등록일시</strong><span>{row.completedAt}</span></div>
        {canCancel && row.correctionData ? <ShipmentCorrectionEditor data={row.correctionData} shipmentDate={date} minimumShelfDays={row.origin === "EXPIRY" ? minimumShelfLifeDays : 0} title="교환 출고 품목 정정" note="원출고 품목의 교환 가능 수량 범위에서 제조번호, 창고와 수량을 수정합니다." /> : <div className="management-readonly-field wide"><strong>교환 제조번호 및 수량</strong><span>{row.replacementLots}</span></div>}
        <label className="wide">출고 메모<textarea name="memo" maxLength={500} defaultValue={row.shipmentMemo} rows={3} /></label>
        <ReturnFields today={today} min={row.shipmentDate} row={row} />
        <div className="form-actions"><button className="secondary-button" type="button" data-dialog-close>닫기</button><SubmitButton className="primary-button" confirmMessage="교환 정보를 수정하시겠습니까? 품목 변경 시 재고와 누적 교환 수량이 함께 정정됩니다.">수정 저장</SubmitButton></div>
      </form> : null}
      {canCancel && row.status !== "CANCELLED" ? <form action={cancelReplacement} className="management-delete-form">
        <input type="hidden" name="replacementId" value={row.id} /><label>교환 취소 사유<input name="reason" maxLength={500} required placeholder="취소 사유" /></label>
        <SubmitButton className="primary-button danger" confirmMessage={row.status === "COMPLETED" ? "교환 출고를 취소하고 실제 차감된 재고를 복구하시겠습니까?" : "교환을 취소하시겠습니까?"}>교환 취소</SubmitButton>
      </form> : null}
    </div>
  </DialogFrame>;
}
