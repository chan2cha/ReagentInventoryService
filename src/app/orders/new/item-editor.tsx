"use client";

import { Trash2 } from "lucide-react";
import { useMemo, useRef, useState } from "react";
import { SearchableSelect, type SearchableSelectOption } from "@/app/searchable-select";
import type { OrderFormAllergen } from "./order-form-data";
import { SetPicker } from "../../order-sets/set-picker";
import { mergeSetRows, type OrderSetSummary } from "@/domain/order-sets";

type Props = {
  allergens: OrderFormAllergen[];
  initialItems?: { allergenId: string; quantity: number }[];
  sets?: OrderSetSummary[];
  disabled?: boolean;
};

export function ItemEditor({ allergens, initialItems, sets, disabled }: Props) {
  const [rows, setRows] = useState(() => initialItems?.length
    ? initialItems.map((item, index) => ({ ...item, quantity: String(item.quantity), rowId: index + 1 }))
    : [{ rowId: 1, allergenId: "", quantity: "" }]);
  const nextRowId = useRef(rows.length + 1);
  const canSubmit = !disabled && allergens.length > 0;
  const selectedIds = useMemo(() => new Set(rows.map((row) => row.allergenId).filter(Boolean)), [rows]);
  const allergenOptions = useMemo<SearchableSelectOption[]>(() => allergens.map((allergen) => ({
    id: allergen.id,
    label: `${allergen.code} · ${allergen.name}`,
    keywords: [allergen.code, allergen.name]
  })), [allergens]);

  function addRow() {
    setRows((current) => [
      ...current,
      { rowId: nextRowId.current++, allergenId: "", quantity: "" }
    ]);
  }

  function removeRow(rowId: number) {
    setRows((current) => current.length > 1
      ? current.filter((row) => row.rowId !== rowId)
      : current);
  }

  function updateAllergen(rowId: number, allergenId: string) {
    setRows((current) => current.map((row) => row.rowId === rowId
      ? { ...row, allergenId }
      : row));
  }

  function updateQuantity(rowId: number, quantity: string) {
    setRows((current) => current.map((row) => row.rowId === rowId
      ? { ...row, quantity }
      : row));
  }

  return (
      <div className="wide order-item-list">
        <div className="order-item-list-header">
          <strong>{sets ? "주문 품목" : "구성 품목"}</strong>
          <div className="table-actions">
            {sets && <SetPicker sets={sets} disabled={!canSubmit} onAdd={(set, count) => {
              const result = mergeSetRows(rows, set.items, count, nextRowId.current);
              nextRowId.current = result.nextRowId;
              setRows(result.rows);
            }} />}
          <button disabled={!canSubmit || rows.length >= allergens.length} onClick={addRow} type="button">
            품목 추가
          </button>
          </div>
        </div>

        {rows.map((row, index) => (
          <div className="order-item-row" key={row.rowId}>
            <SearchableSelect
              disabled={!canSubmit}
              excludedIds={Array.from(selectedIds).filter((id) => id !== row.allergenId)}
              label="시약명"
              name="allergenId"
              onChange={(allergenId) => updateAllergen(row.rowId, allergenId)}
              options={allergenOptions}
              placeholder="시약 코드 또는 시약명 검색"
              ignoreUnselectedQuery={sets !== undefined}
              required={sets === undefined}
              value={row.allergenId}
            />
            <label>
              {sets ? "주문 수량" : "기본 수량"}
              <input
                disabled={!canSubmit}
                inputMode="numeric"
                max={sets && !row.allergenId ? undefined : 2147483647}
                min={sets && !row.allergenId ? undefined : 1}
                name="quantity"
                onChange={(event) => updateQuantity(row.rowId, event.target.value)}
                placeholder="0"
                required={sets === undefined}
                step={sets && !row.allergenId ? "any" : 1}
                type="number"
                value={row.quantity}
              />
            </label>
            <button
              aria-label={`${index + 1}번째 품목 삭제`}
              className="row-icon-button"
              disabled={rows.length === 1}
              onClick={() => removeRow(row.rowId)}
              title="품목 삭제"
              type="button"
            >
              <Trash2 aria-hidden="true" size={16} />
            </button>
          </div>
        ))}
      </div>
  );
}
