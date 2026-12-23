"use client";

import { useEffect, useRef, useState } from "react";
import type { OrderSetSummary } from "@/domain/order-sets";
import type { OrderFormAllergen } from "../orders/new/order-form-data";
import { ItemEditor } from "../orders/new/item-editor";
import { SubmitButton } from "../submit-button";
import { saveOrderSet } from "./actions";

type Props = { set?: OrderSetSummary; allergens: OrderFormAllergen[] };

export function SetEditor(props: Props) {
  const [open, setOpen] = useState(false);
  return <>
    <button type="button" className={props.set ? "table-action secondary" : "primary-button"}
      onClick={() => setOpen(true)}>{props.set ? "수정" : "세트 등록"}</button>
    {open && <EditorDialog {...props} onClose={() => setOpen(false)} />}
  </>;
}

function EditorDialog({ set, allergens, onClose }: Props & { onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [error, setError] = useState("");
  const [name, setName] = useState(set?.name ?? "");
  const title = set ? "세트 수정" : "세트 등록";
  useEffect(() => { ref.current?.showModal(); }, []);
  return <dialog ref={ref} className="registration-dialog order-management-dialog" aria-label={title} onClose={onClose}>
    <header><h2>{title}</h2></header>
    <div className="dialog-content">
      <form className="entry-form"
        action={async data => {
          const message = await saveOrderSet(data);
          if (message) setError(message);
          else ref.current?.close();
        }}>
        <input name="id" value={set?.id ?? ""} type="hidden" />
        <label className="wide">세트명<input name="name" value={name} onChange={event => setName(event.target.value)} required /></label>
        <ItemEditor allergens={allergens} initialItems={set?.items} />
        {error && <p role="alert" className="wide">{error}</p>}
        <div className="form-actions">
          <button type="button" className="secondary-button" onClick={() => ref.current?.close()}>취소</button>
          <SubmitButton className="primary-button" pendingLabel="저장 중...">저장</SubmitButton>
        </div>
      </form>
    </div>
  </dialog>;
}
