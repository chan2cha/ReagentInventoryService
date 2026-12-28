"use client";

/** 주문별 출고 수량을 입력하고, 서비스가 계산한 LOT 배정 결과를 사용자에게 안내한다. */

import type { ShipmentAllocationItemRow, ShipmentOrderRow } from "./shipment-data";
import { confirmShipment } from "./actions";
import { SubmitButton } from "../submit-button";
import { DialogFrame } from "../dialog-frame";
import { useRef, useState } from "react";
import { useConfirmationDialog } from "../confirmation-dialog";
import { SearchableSelect, type SearchableSelectOption } from "../searchable-select";
import { ALL_SHIPMENT_WAREHOUSES } from "@/domain/warehouse";

type AllocationLot = ShipmentAllocationItemRow["lots"][number];
type AllocationItem = NonNullable<ShipmentOrderRow["allocationItems"]>[number];

export function shipmentPreflightError(
  items: readonly AllocationItem[],
  allocatedByItem: Readonly<Record<string, number>>,
  shipmentMemo: string
) {
  let totalAllocatedQuantity = 0;

  for (const item of items) {
    const allocatedQuantity = allocatedByItem[item.id] ?? 0;
    if (!Number.isInteger(allocatedQuantity) || allocatedQuantity < 0) {
      return `${item.code} 시약의 출고 수량을 0 이상의 정수로 입력하세요.`;
    }
    if (allocatedQuantity > item.quantity) {
      return `${item.code} 시약은 주문 수량 ${item.quantity}개를 초과해 출고할 수 없습니다.`;
    }
    totalAllocatedQuantity += allocatedQuantity;
  }

  if (totalAllocatedQuantity === 0) {
    return "출고할 수량을 1개 이상 배정하세요.";
  }

  if (shipmentMemo.length > 500) {
    return "출고 메모는 500자 이하로 입력하세요.";
  }

  const isPartialShipment = items.some(
    (item) => (allocatedByItem[item.id] ?? 0) < item.quantity
  );
  if (isPartialShipment && !shipmentMemo.trim()) {
    return "부분 출고 시에는 출고 메모를 반드시 입력하세요.";
  }

  return null;
}

export function prioritizeShipmentLot(
  lots: AllocationLot[],
  orderQuantity: number,
  preferredLotId: string
) {
  let remaining = orderQuantity;
  const preferred = lots.find((lot) => lot.id === preferredLotId);
  const orderedLots = preferred
    ? [preferred, ...lots.filter((lot) => lot.id !== preferredLotId)]
    : lots;
  const quantities: Record<string, number> = {};

  for (const lot of orderedLots) {
    const quantity = Math.min(remaining, lot.currentQuantity);
    quantities[lot.id] = quantity;
    remaining -= quantity;
  }

  return quantities;
}

export function allocationItemsForShipmentDate(
  items: readonly AllocationItem[],
  shipmentDate: string,
  warehousesByItem: Readonly<Record<string, string>> = {}
) {
  return items.map((item) => {
    const warehouse = warehousesByItem[item.id] ?? ALL_SHIPMENT_WAREHOUSES;
    const eligibleLots = item.lots.filter((lot) => (
      (warehouse === ALL_SHIPMENT_WAREHOUSES || lot.warehouse === warehouse)
      && lot.receivedDate <= shipmentDate && lot.expirationDate >= shipmentDate
    ));
    const recommended = prioritizeShipmentLot(eligibleLots, item.quantity, "");
    return {
      ...item,
      availableQuantity: eligibleLots.reduce((sum, lot) => sum + lot.currentQuantity, 0),
      lots: eligibleLots.map((lot) => ({ ...lot, recommendedQuantity: recommended[lot.id] ?? 0 }))
    };
  });
}

export function shipmentWarehouseOptions(items: readonly AllocationItem[]): SearchableSelectOption[] {
  const warehouses = new Map<string, SearchableSelectOption>();
  for (const item of items) {
    for (const lot of item.lots) {
      warehouses.set(lot.warehouse, { id: lot.warehouse, label: lot.warehouseName, description: lot.warehouse });
    }
  }
  return [
    { id: ALL_SHIPMENT_WAREHOUSES, label: "전체 창고", description: "여러 창고의 재고 배정 가능" },
    ...[...warehouses.values()].sort((left, right) => left.label.localeCompare(right.label, "ko-KR"))
  ];
}

function recommendedTotals(items: readonly AllocationItem[]) {
  return Object.fromEntries(items.map((item) => [
    item.id,
    item.lots.reduce((total, lot) => total + lot.recommendedQuantity, 0)
  ]));
}

export function AllocationItemEditor({
  sourceItem,
  shipmentDate,
  warehouse,
  onWarehouseChange,
  onAllocatedQuantityChange
}: {
  sourceItem: AllocationItem;
  shipmentDate: string;
  warehouse: string;
  onWarehouseChange: (warehouse: string, quantity: number) => void;
  onAllocatedQuantityChange: (quantity: number) => void;
}) {
  const [warehouseSelection, setWarehouseSelection] = useState(warehouse);
  const [item] = allocationItemsForShipmentDate([sourceItem], shipmentDate, { [sourceItem.id]: warehouse });
  const recommended = () => Object.fromEntries(
    item.lots.map((lot) => [lot.id, lot.recommendedQuantity])
  );
  const [quantities, setQuantities] = useState<Record<string, number>>(recommended);
  const allocatedQuantity = item.lots.reduce(
    (total, lot) => total + (quantities[lot.id] ?? 0),
    0
  );
  const allocationState = allocatedQuantity === item.quantity
    ? { className: "complete", label: "배정 완료" }
    : allocatedQuantity < item.quantity
      ? { className: "insufficient", label: `부족 ${item.quantity - allocatedQuantity}개` }
      : { className: "excess", label: `초과 ${allocatedQuantity - item.quantity}개` };
  const applyQuantities = (nextQuantities: Record<string, number>) => {
    setQuantities(nextQuantities);
    onAllocatedQuantityChange(item.lots.reduce(
      (total, lot) => total + (nextQuantities[lot.id] ?? 0),
      0
    ));
  };

  return <section className="allocation-item">
    <header>
      <div className="allocation-item-heading">
        <strong>{item.code} · {item.name}</strong>
        <span>주문 수량 <b>{item.quantity}개</b> · 출고 가능 {item.availableQuantity}개</span>
      </div>
      <div className="shipment-warehouse-field">
        <input name="shipmentItemId" type="hidden" value={item.id} />
        <SearchableSelect
          label="출고 창고"
          ariaLabel={`${item.code} 출고 창고`}
          name="shipmentItemWarehouse"
          options={shipmentWarehouseOptions([sourceItem])}
          placeholder="창고명 또는 코드 검색"
          required
          showAllWhenSelected
          value={warehouseSelection}
          onChange={(nextWarehouse) => {
            setWarehouseSelection(nextWarehouse);
            if (!nextWarehouse || nextWarehouse === warehouse) return;
            const [nextItem] = allocationItemsForShipmentDate([sourceItem], shipmentDate, { [item.id]: nextWarehouse });
            setQuantities(Object.fromEntries(nextItem.lots.map((lot) => [lot.id, lot.recommendedQuantity])));
            onWarehouseChange(nextWarehouse, recommendedTotals([nextItem])[item.id]);
          }}
        />
      </div>
      <div className="allocation-item-status">
        <small className={allocationState.className}>
          배정 {allocatedQuantity}개 · {allocationState.label}
        </small>
        <button
          className="allocation-reset"
          onClick={() => applyQuantities(recommended())}
          type="button"
        >
          추천안 복원
        </button>
      </div>
    </header>
    <div className="table-wrap">
      <table className="data-table allocation-table">
        <thead>
          <tr>
            <th>제조번호</th>
            <th>창고</th>
            <th>입고일자</th>
            <th>유통기한</th>
            <th>현재고</th>
            <th>기본 배정</th>
            <th>LOT 변경</th>
            <th>출고 수량</th>
          </tr>
        </thead>
        <tbody>
          {item.lots.map((lot) => <tr className={(quantities[lot.id] ?? 0) > 0 ? "allocation-selected-row" : undefined} key={lot.id}>
            <td>{lot.lotNo}<input name="allocationItemId" type="hidden" value={item.id} /><input name="lotId" type="hidden" value={lot.lotId} /><input name="warehouse" type="hidden" value={lot.warehouse} /></td>
            <td><span className="warehouse-label">{lot.warehouseName}</span></td>
            <td>{lot.receivedDate}</td>
            <td>{lot.expirationDate}</td>
            <td>{lot.currentQuantity}</td>
            <td>{lot.recommendedQuantity > 0 ? <span className="allocation-recommended">추천 {lot.recommendedQuantity}개</span> : "대체 가능"}</td>
            <td>
              <button
                className="allocation-priority-button"
                onClick={() => applyQuantities(prioritizeShipmentLot(item.lots, item.quantity, lot.id))}
                type="button"
              >
                이 제조번호 선택
              </button>
            </td>
            <td>
              <input
                aria-label={`${item.code} ${lot.lotNo} ${lot.warehouseName} 출고 수량`}
                max={lot.currentQuantity}
                min="0"
                name="quantity"
                onChange={(event) => {
                  const nextQuantity = Number(event.target.value);
                  applyQuantities({
                    ...quantities,
                    [lot.id]: Number.isFinite(nextQuantity)
                      ? Math.min(lot.currentQuantity, Math.max(0, nextQuantity))
                      : 0
                  });
                }}
                required
                type="number"
                value={quantities[lot.id] ?? 0}
              />
            </td>
          </tr>)}
          {item.lots.length === 0 ? <tr><td colSpan={8}>출고 가능한 LOT가 없습니다.</td></tr> : null}
        </tbody>
      </table>
    </div>
  </section>;
}

export function ShipmentAllocationDialog({ order, today }: { order: ShipmentOrderRow; today: string }) {
  const [shipmentDate, setShipmentDate] = useState(today);
  const [allocationWarehouses, setAllocationWarehouses] = useState<Record<string, string>>({});
  const sourceItems = order.allocationItems ?? [];
  const warehouseOptions = shipmentWarehouseOptions(sourceItems);
  const items = allocationItemsForShipmentDate(sourceItems, shipmentDate, allocationWarehouses);
  const { alert, confirm } = useConfirmationDialog();
  const confirmedSubmitRef = useRef(false);
  const [allocatedByItem, setAllocatedByItem] = useState<Record<string, number>>(
    () => recommendedTotals(items)
  );
  const isPartialShipment = items.some(
    (item) => (allocatedByItem[item.id] ?? 0) < item.quantity
  );
  const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    if (confirmedSubmitRef.current) {
      confirmedSubmitRef.current = false;
      return;
    }

    event.preventDefault();
    const form = event.currentTarget;
    if (!form.checkValidity()) {
      form.reportValidity();
      return;
    }

    const formData = new FormData(form);
    const shipmentMemo = String(formData.get("shipmentMemo") ?? "");
    const error = shipmentPreflightError(items, allocatedByItem, shipmentMemo);

    if (error) {
      await alert({ message: error, tone: "danger", title: "출고 내용을 확인하세요" });
      return;
    }

    const quantities = formData.getAll("quantity");
    const allocationItemIds = formData.getAll("allocationItemId");
    const warehouses = formData.getAll("warehouse");
    const warehouseSummary = items.flatMap((item) => {
      const allocatedWarehouses = [...new Set(warehouses
        .filter((_, index) => allocationItemIds[index] === item.id && Number(quantities[index]) > 0)
        .map((warehouse) => warehouseOptions.find((option) => option.id === warehouse)?.label ?? String(warehouse)))];
      return allocatedWarehouses.length ? [`${item.code}: ${allocatedWarehouses.join(", ")}`] : [];
    });
    const confirmed = await confirm({
      confirmLabel: "출고 확정",
      message: `실제 출고일 ${shipmentDate}, 품목별 출고 창고 ${warehouseSummary.join(" / ")}의 표시된 LOT와 수량으로 출고를 확정하시겠습니까? 부족분은 재주문으로 생성됩니다.`,
      title: "출고를 확정할까요?"
    });
    if (confirmed) {
      confirmedSubmitRef.current = true;
      form.requestSubmit();
    }
  };

  return <DialogFrame
    className="shipment-allocation-dialog"
    eyebrow="SHIPMENT ALLOCATION"
    subtitle={<span>{order.orderNo} · {order.clientName}</span>}
    showPlus={false} 
    title="출고 LOT 배정"
    triggerClassName="table-action"
    triggerDisabled={order.source !== "database" || items.length === 0}
    triggerLabel="출고 진행"
  >
      <form action={confirmShipment} className="shipment-allocation-form" onSubmit={handleSubmit}>
        <input name="orderId" type="hidden" value={order.id} />
        <input name="shortageRevision" type="hidden" value={order.shortageRevision ?? 0} />
        <div className="shipment-allocation-workspace">
          <p className="allocation-intro">품목마다 출고 창고를 검색하여 선택하세요. 같은 품목을 여러 창고에서 출고하려면 해당 품목의 ‘전체 창고’를 선택하세요. 유통기한이 빠른 순서로 기본 배정하며, 부족분은 별도 재주문으로 생성됩니다.</p>
          <label className="shipment-date-field">
            <span>실제 출고일 <small>출고일 변경 시 LOT 배정안이 다시 계산됩니다.</small></span>
            <input
              type="date"
              name="shipmentDate"
              value={shipmentDate}
              max={today}
              required
              onChange={(event) => {
                const date = event.currentTarget.value;
                setShipmentDate(date);
                setAllocatedByItem(recommendedTotals(allocationItemsForShipmentDate(sourceItems, date, allocationWarehouses)));
              }}
            />
          </label>
          {sourceItems.map((item) => (
            <AllocationItemEditor
              sourceItem={item}
              shipmentDate={shipmentDate}
              warehouse={allocationWarehouses[item.id] ?? ALL_SHIPMENT_WAREHOUSES}
              key={`${item.id}:${shipmentDate}`}
              onWarehouseChange={(warehouse, quantity) => {
                setAllocationWarehouses((current) => ({ ...current, [item.id]: warehouse }));
                setAllocatedByItem((current) => ({ ...current, [item.id]: quantity }));
              }}
              onAllocatedQuantityChange={(quantity) => {
                setAllocatedByItem((current) => ({ ...current, [item.id]: quantity }));
              }}
            />
          ))}
          <label className="shipment-memo-field">
            <span>
              출고 메모
              <small>
                {isPartialShipment ? "부분 출고 시 필수 · 최대 500자" : "선택 입력 · 최대 500자"}
              </small>
            </span>
            <textarea
              maxLength={500}
              name="shipmentMemo"
              placeholder="LOT 변경 사유나 출고 시 참고사항을 입력하세요."
              aria-required={isPartialShipment}
              rows={3}
            />
          </label>
        </div>
        <div className="allocation-actions"><button className="secondary-button" data-dialog-close type="button">취소</button><SubmitButton className="primary-button">출고 확정</SubmitButton></div>
      </form>
  </DialogFrame>;
}
