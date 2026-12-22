"use client";

import { useRef, useState } from "react";
import { Trash2 } from "lucide-react";
import { SearchableSelect } from "../searchable-select";
import type { ShipmentCorrectionData } from "./shipment-data";
import { addDateOnlyDays } from "@/lib/date";

type Row = { id: string; orderItemId: string; stockId: string; quantity: string };

export function ShipmentCorrectionEditor({ data, shipmentDate, minimumShelfDays = 0, title = "출고 품목 정정", note = "원주문 품목으로 수정할 수 있습니다. 실제 출고 수량에 맞춰 재고와 부족분 재주문을 정정합니다." }: { data: ShipmentCorrectionData; shipmentDate: string; minimumShelfDays?: number; title?: string; note?: string }) {
  const [rows, setRows] = useState<Row[]>(() => data.allocations.map((item) => ({ ...item, quantity: String(item.quantity) })));
  const nextRow = useRef(1);
  const productOptions = data.orderItems.map((item) => ({
    id: item.id, label: `${item.code} · ${item.name}`, description: `원주문 ${item.quantity}개`
  }));

  function updateRow(id: string, changes: Partial<Row>) {
    setRows((current) => current.map((row) => row.id === id ? { ...row, ...changes } : row));
  }

  return <div className="order-item-list shipment-correction-editor">
    <input type="hidden" name="shipmentItemsSnapshot" value={data.snapshot} />
    <div className="order-item-list-header">
      <strong>{title}</strong>
      <button type="button" onClick={() => {
        const id = `new-${nextRow.current++}`;
        setRows((current) => [...current, { id, orderItemId: "", stockId: "", quantity: "" }]);
      }}>품목 추가</button>
    </div>
    <p className="shipment-correction-note">{note}</p>
    {rows.map((row, index) => {
      const product = data.orderItems.find((item) => item.id === row.orderItemId);
      const stock = data.stocks.find((item) => item.id === row.stockId);
      const minimumExpiry = shipmentDate ? addDateOnlyDays(shipmentDate, minimumShelfDays).toISOString().slice(0, 10) : "";
      const stockOptions = data.stocks.filter((item) => item.allergenId === product?.allergenId && (
        item.id === row.stockId || (item.selectable && item.receivedDate <= shipmentDate && item.expirationDate >= minimumExpiry)
      )).map((item) => ({
        id: item.id,
        label: `${item.lotNo} · ${item.warehouseName}`,
        description: `배정 가능 ${item.quantity}개 · 유통기한 ${item.expirationDate}`,
        keywords: [item.warehouse]
      }));

      return <div className="shipment-correction-row" key={row.id}>
        <SearchableSelect
          label="출고제품"
          ariaLabel={`${index + 1}번째 출고제품`}
          name="correctionOrderItemId"
          options={productOptions}
          placeholder="원주문 시약 검색"
          value={row.orderItemId}
          required
          showAllWhenSelected
          onChange={(orderItemId) => updateRow(row.id, { orderItemId, stockId: "" })}
        />
        <SearchableSelect
          key={row.orderItemId}
          label="제조번호·창고"
          ariaLabel={`${index + 1}번째 제조번호·창고`}
          name="correctionStockId"
          options={stockOptions}
          placeholder="제조번호 또는 창고 검색"
          value={row.stockId}
          disabled={!product}
          required
          showAllWhenSelected
          onChange={(stockId) => updateRow(row.id, { stockId })}
        />
        <label>
          출고 수량
          <input aria-label={`${index + 1}번째 출고 수량`} type="number" min="1" step="1" max={stock && product ? Math.min(stock.quantity, product.quantity) : undefined}
            name="correctionQuantity" required value={row.quantity} onChange={(event) => updateRow(row.id, { quantity: event.target.value })} />
        </label>
        <button aria-label={`${index + 1}번째 출고 품목 삭제`} className="row-icon-button" disabled={rows.length === 1} type="button" onClick={() => setRows((current) => current.filter((item) => item.id !== row.id))}>
          <Trash2 aria-hidden="true" size={16} />
        </button>
      </div>;
    })}
  </div>;
}
