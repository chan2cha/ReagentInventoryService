"use client";

import { DialogFrame } from "./dialog-frame";

export type ItemQuantity = {
  code: string;
  quantity: number;
};

type ItemQuantitySummaryProps = {
  items: ItemQuantity[];
  summarizeAt?: number;
  previewCount?: number;
  shipped?: boolean;
  dialogSubtitle?: string;
};

export function ItemQuantitySummary({
  items,
  summarizeAt,
  previewCount,
  shipped = false,
  dialogSubtitle
}: ItemQuantitySummaryProps) {
  const shouldSummarize = previewCount !== undefined
    ? items.length > previewCount
    : summarizeAt !== undefined && items.length >= summarizeAt;
  const visibleItems = shouldSummarize ? items.slice(0, previewCount ?? 0) : items;
  const badges = <div className="item-quantity-summary">
    {visibleItems.map((item, index) => <span key={`${item.code}-${index}`}><strong>{item.code}</strong><b>{item.quantity}개</b></span>)}
  </div>;

  if (shouldSummarize) {
    const totalQuantity = items.reduce((total, item) => total + item.quantity, 0);

    return <div className="item-quantity-condensed">
      {visibleItems.length > 0 ? badges : <span className="item-quantity-overview">
        <strong>품목 {items.length}종</strong>
        <b>총 {totalQuantity}개</b>
      </span>}
      <DialogFrame
        className="item-quantity-dialog"
        eyebrow="ORDER ITEMS"
        showPlus={false}
        subtitle={dialogSubtitle ? <span>{dialogSubtitle}</span> : undefined}
        title={shipped ? "출고 품목 상세" : "주문 품목 상세"}
        triggerClassName="item-quantity-more"
        triggerLabel={visibleItems.length ? `외 ${items.length - visibleItems.length}건 더보기` : "더보기"}
      >
        <div className="item-quantity-dialog-body">
          <p>전체 {items.length}건 · 총 {totalQuantity}개</p>
          <ul>
            {items.map((item, index) => <li key={`${item.code}-${index}`}>
              <strong>{item.code}</strong>
              <span>{item.quantity}개</span>
            </li>)}
          </ul>
          <div className="item-quantity-dialog-total">
            <span>총 {items.length}{shipped ? "건" : "종"}</span>
            <strong>{totalQuantity}개</strong>
          </div>
        </div>
      </DialogFrame>
    </div>;
  }

  return badges;
}
