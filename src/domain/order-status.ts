export const ORDER_STATUS_KINDS = [
  "RECEIVED",
  "READY_TO_SHIP",
  "SHIPPED",
  "CANCELLED"
] as const;

export type OrderStatusKind = (typeof ORDER_STATUS_KINDS)[number];
export type OrderStatusFilter = OrderStatusKind | "ALL";
export type OrderStatusLabel = "접수" | "준비중" | "출고완료" | "취소";

const orderStatusLabels = {
  RECEIVED: "접수",
  READY_TO_SHIP: "준비중",
  SHIPPED: "출고완료",
  CANCELLED: "취소"
} satisfies Record<OrderStatusKind, OrderStatusLabel>;

export function isOrderStatusKind(value: string): value is OrderStatusKind {
  return (ORDER_STATUS_KINDS as readonly string[]).includes(value);
}

export function isOrderStatusFilter(value: string): value is OrderStatusFilter {
  return value === "ALL" || isOrderStatusKind(value);
}

export function orderStatusLabel(status: OrderStatusKind): OrderStatusLabel {
  return orderStatusLabels[status];
}
