"use client";

import { AlertTriangle } from "lucide-react";
import { useId, useRef } from "react";
import type { WarehouseOption } from "@/domain/warehouse";
import type { ReceivingAllergen } from "../receiving/receiving-data";
import { RegistrationDialog } from "../registration-dialog";
import { SubmitButton } from "../submit-button";
import { updateReceiving, voidReceiving } from "./actions";
import type { ReceivingRow } from "./receiving-data";

export function ReceivingManagementDialog({
  allergens,
  canCancel,
  receiving,
  warehouses
}: {
  allergens: ReceivingAllergen[];
  canCancel: boolean;
  receiving: ReceivingRow;
  warehouses: readonly WarehouseOption[];
}) {
  const identityLocked = !receiving.canEditIdentity;
  const inventoryLocked = !receiving.canEditInventory;
  const cancellationDialogRef = useRef<HTMLDialogElement>(null);
  const cancellationFormRef = useRef<HTMLFormElement>(null);
  const cancellationTitleId = useId();
  const cancellationDescriptionId = useId();
  const canVoid = canCancel && receiving.canVoid;
  const closeCancellationDialog = () => {
    cancellationFormRef.current?.reset();
    cancellationDialogRef.current?.close();
  };

  return (
    <>
      <RegistrationDialog
        dialogClassName="receiving-management-dialog"
        showPlus={false}
        title="입고 정보 관리"
        triggerClassName="table-action secondary"
        triggerLabel="관리"
      >
        <form action={updateReceiving} className="entry-form compact-entry-form">
          <input name="receivingId" type="hidden" value={receiving.id} />
          <label>
            <span>시약명</span>
            {identityLocked ? (
              <>
                <input name="allergenId" type="hidden" value={receiving.allergenId} />
                <input readOnly value={`${receiving.allergenCode} · ${receiving.allergenName}`} />
              </>
            ) : (
              <select defaultValue={receiving.allergenId} name="allergenId" required>
                {allergens.map((allergen) => (
                  <option key={allergen.id} value={allergen.id}>{allergen.code} · {allergen.name}</option>
                ))}
              </select>
            )}
          </label>
          <label>
            <span>제조번호</span>
            <input defaultValue={receiving.lotNo} name="lotNo" readOnly={identityLocked} required />
          </label>
          <label>
            <span>입고 수량</span>
            <input defaultValue={receiving.quantity} min="1" name="quantity" readOnly={inventoryLocked} required type="number" />
          </label>
          <label>
            <span>입고 창고</span>
            {inventoryLocked ? (
              <>
                <input name="warehouse" type="hidden" value={receiving.warehouse} />
                <input readOnly value={warehouses.find((warehouse) => warehouse.code === receiving.warehouse)?.name ?? receiving.warehouse} />
              </>
            ) : (
              <select defaultValue={receiving.warehouse} name="warehouse" required>
                {warehouses.map((warehouse) => (
                  <option key={warehouse.code} value={warehouse.code}>{warehouse.name}</option>
                ))}
              </select>
            )}
          </label>
          <label>
            <span>입고일</span>
            <input defaultValue={receiving.receivedDate} name="receivedDate" required type="date" />
          </label>
          <label>
            <span>유통기한</span>
            <input defaultValue={receiving.expirationDate} name="expirationDate" readOnly={identityLocked} required type="date" />
          </label>
          <label className="wide">
            <span>메모</span>
            <textarea defaultValue={receiving.memo} name="memo" rows={3} />
          </label>
          {identityLocked || inventoryLocked ? (
            <p className="wide table-muted">
              {identityLocked ? "이 입고 이후 후속 처리 이력 때문에 시약·제조번호·유통기한 변경이 제한됩니다. " : ""}
              {inventoryLocked ? "후속 재고처리 이력 때문에 수량·창고 변경이 제한됩니다." : ""}
            </p>
          ) : null}
          <div className="form-actions wide">
            <button className="secondary-button" data-dialog-close type="button">닫기</button>
            {canVoid ? (
              <button
                className="primary-button danger"
                onClick={() => cancellationDialogRef.current?.showModal()}
                type="button"
              >
                입고 취소
              </button>
            ) : null}
            <SubmitButton className="primary-button" pendingLabel="저장 중...">수정 저장</SubmitButton>
          </div>
        </form>
      </RegistrationDialog>

      {canVoid ? (
        <dialog
          aria-describedby={cancellationDescriptionId}
          aria-labelledby={cancellationTitleId}
          className="confirmation-dialog receiving-cancellation-dialog"
          onCancel={(event) => {
            event.preventDefault();
            closeCancellationDialog();
          }}
          onClick={(event) => {
            if (event.target === event.currentTarget) closeCancellationDialog();
          }}
          ref={cancellationDialogRef}
        >
          <form
            action={voidReceiving}
            className="confirmation-dialog-content"
            ref={cancellationFormRef}
          >
            <input name="receivingId" type="hidden" value={receiving.id} />
            <div className="confirmation-dialog-icon danger">
              <AlertTriangle aria-hidden="true" size={20} />
            </div>
            <div>
              <h2 id={cancellationTitleId}>입고를 취소할까요?</h2>
              <p id={cancellationDescriptionId}>
                {receiving.allergenName} {receiving.lotNo} 입고 {receiving.quantity}개가 재고에서 차감됩니다.
              </p>
            </div>
            <label className="receiving-cancellation-reason">
              <span>취소 사유</span>
              <input autoFocus maxLength={200} name="reason" placeholder="오등록 사유를 입력하세요" required />
            </label>
            <div className="confirmation-dialog-actions">
              <button className="secondary-button" onClick={closeCancellationDialog} type="button">돌아가기</button>
              <SubmitButton className="primary-button danger" pendingLabel="취소 중...">입고 취소 진행</SubmitButton>
            </div>
          </form>
        </dialog>
      ) : null}
    </>
  );
}
