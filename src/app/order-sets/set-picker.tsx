"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { OrderSetSummary } from "@/domain/order-sets";

type Props = {
  sets: OrderSetSummary[];
  disabled: boolean;
  onAdd: (set: OrderSetSummary, count: number) => void;
};

export function SetPicker(props: Props) {
  const [open, setOpen] = useState(false);
  return <>
    <button type="button" disabled={props.disabled || !props.sets.length} onClick={() => setOpen(true)}
      title={props.sets.length ? undefined : "불러올 수 있는 세트가 없습니다."}>세트 불러오기</button>
    {open && createPortal(<PickerDialog {...props} onClose={() => setOpen(false)} />, document.body)}
  </>;
}

function PickerDialog({ sets, onAdd, onClose }: Props & { onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [id, setId] = useState(sets[0]?.id);
  const [count, setCount] = useState("1");
  const [error, setError] = useState("");
  const selected = sets.find(set => set.id === id);
  useEffect(() => { ref.current?.showModal(); }, []);
  return <dialog ref={ref} className="registration-dialog" aria-label="세트 불러오기" onClose={onClose}>
    <header><h2>세트 불러오기</h2></header>
    <div className="dialog-content">
      <form className="entry-form" onSubmit={event => {
        event.preventDefault();
        event.stopPropagation();
        if (!selected) return;
        try {
          onAdd(selected, Number(count));
          ref.current?.close();
        } catch {
          setError("기존 수량과 합산한 각 품목 수량은 1~2,147,483,647 사이의 정수여야 합니다.");
        }
      }}>
        <label className="wide">세트명<select value={id} onChange={e => setId(e.target.value)}>
          {sets.map(set => <option key={set.id} value={set.id}>{set.name}</option>)}
        </select></label>
        <label className="wide">세트 수량<input type="number" min="1" max="2147483647" step="1" required value={count}
          onChange={e => setCount(e.target.value)} /></label>
        <ul className="wide">{selected?.items.map(item => <li key={item.allergenId}>
          {item.allergen.code} · {item.allergen.name} (세트당 {item.quantity}개)
        </li>)}</ul>
        {error && <p className="wide" role="alert">{error}</p>}
        <div className="form-actions">
          <button className="secondary-button" type="button" onClick={() => ref.current?.close()}>취소</button>
          <button className="primary-button" type="submit">주문에 추가</button>
        </div>
      </form>
    </div>
  </dialog>;
}
