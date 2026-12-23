"use client";

import { useMemo, useState } from "react";
import { DialogFrame } from "../dialog-frame";
import { SearchableSelect, type SearchableSelectOption } from "../searchable-select";
import { SubmitButton } from "../submit-button";
import { cancelReplacement, updateDefectReplacement } from "./actions";

type Candidate = {
  id: string;
  clientName: string;
  orderNo: string;
  allergenCode: string;
  allergenName: string;
  lotNo: string;
  shippedQuantity: number;
  remainingQuantity?: number;
  processorName?: string;
};

type EditableDefectReplacement = {
  id: string;
  replacementNo: string;
  originalShipmentItemId: string;
  clientName: string;
  orderNo: string;
  allergenCode: string;
  allergenName: string;
  originalLotNo: string;
  shippedQuantity: number;
  remainingQuantity?: number;
  quantity: number;
  reason: string | null;
};

export function DefectReplacementManagementDialog({
  replacement,
  candidates
}: {
  replacement: EditableDefectReplacement;
  candidates: readonly Candidate[];
}) {
  const [shipmentItemId, setShipmentItemId] = useState(replacement.originalShipmentItemId);
  const availableCandidates = useMemo<Candidate[]>(() => [{
    id: replacement.originalShipmentItemId,
    clientName: replacement.clientName,
    orderNo: replacement.orderNo,
    allergenCode: replacement.allergenCode,
    allergenName: replacement.allergenName,
    lotNo: replacement.originalLotNo,
    shippedQuantity: replacement.shippedQuantity,
    remainingQuantity: (replacement.remainingQuantity ?? replacement.shippedQuantity - replacement.quantity) + replacement.quantity
  }, ...candidates.filter((candidate) => candidate.id !== replacement.originalShipmentItemId)], [candidates, replacement]);
  const options = useMemo<SearchableSelectOption[]>(() => availableCandidates.map((item) => ({
    id: item.id,
    label: `${item.allergenCode} · ${item.allergenName}`,
    description: [
      item.clientName,
      item.orderNo,
      item.lotNo,
      `출고 ${item.shippedQuantity}개`,
      item.processorName ? `처리자 ${item.processorName}` : ""
    ].filter(Boolean).join(" · "),
    keywords: [item.clientName, item.orderNo, item.allergenCode, item.allergenName, item.lotNo, item.processorName ?? ""]
  })), [availableCandidates]);
  const selectedCandidate = availableCandidates.find((candidate) => candidate.id === shipmentItemId);

  return <DialogFrame
    className="replacement-defect-dialog"
    eyebrow="DEFECT REPLACEMENT MANAGEMENT"
    showPlus={false}
    subtitle={<span>{replacement.replacementNo}</span>}
    title="제품 하자 교환 수정 및 취소"
    triggerClassName="table-action secondary"
    triggerLabel="관리"
  >
    <div className="management-dialog-body">
      <form action={updateDefectReplacement} className="entry-form compact-entry-form">
        <input name="replacementId" type="hidden" value={replacement.id} />
        <p className="wide management-dialog-note">교환 출고 전까지 기존 출고 품목, 수량과 하자 사유를 수정할 수 있습니다.</p>
        <SearchableSelect
          className="wide"
          label="기존 출고 품목"
          name="shipmentItemId"
          onChange={setShipmentItemId}
          options={options}
          placeholder="거래처, 주문번호, 시약명 또는 제조번호 검색"
          required
          value={shipmentItemId}
        />
        <label><span>교환 수량</span><input
          defaultValue={replacement.quantity}
          max={selectedCandidate?.remainingQuantity ?? selectedCandidate?.shippedQuantity}
          min={1}
          name="quantity"
          required
          step={1}
          type="number"
        /></label>
        <label className="wide"><span>제품 하자 사유</span><textarea
          defaultValue={replacement.reason ?? ""}
          maxLength={500}
          name="reason"
          placeholder="예: 포장 파손, 이물 확인, 외관 불량"
          required
        /></label>
        <div className="form-actions wide">
          <button className="secondary-button" data-dialog-close type="button">닫기</button>
          <SubmitButton className="primary-button" pendingLabel="저장 중..."
            confirmMessage={`${replacement.replacementNo} 제품 하자 교환 내역을 수정하시겠습니까?`}>수정 저장</SubmitButton>
        </div>
      </form>
      <form action={cancelReplacement} className="management-delete-form">
        <input name="replacementId" type="hidden" value={replacement.id} />
        <label><span>교환 내역 취소</span><input
          aria-label="제품 하자 교환 취소 사유"
          maxLength={200}
          name="reason"
          placeholder="취소 사유를 입력하세요."
          required
        /></label>
        <SubmitButton
          className="primary-button danger"
          confirmMessage={`${replacement.replacementNo} 제품 하자 교환 내역을 취소하시겠습니까?`}
          pendingLabel="취소 중..."
        >취소</SubmitButton>
      </form>
    </div>
  </DialogFrame>;
}
