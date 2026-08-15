export const RECEIVING_REF_PREFIX = "RECEIVING";

export function isReceivingMovement(refType: string | null) {
  return refType?.startsWith(RECEIVING_REF_PREFIX) ?? false;
}

export function receivingHistoryFlags(
  receivedAt: Date,
  movements: readonly { createdAt: Date; refType: string | null }[]
) {
  const operational = movements.filter((movement) => !isReceivingMovement(movement.refType));

  return {
    hasAnyOperationalHistory: operational.length > 0,
    hasSubsequentOperationalHistory: operational.some((movement) => movement.createdAt >= receivedAt)
  };
}

export function receivingOriginLabel(origin: "MANUAL" | "IMPORT" | "LEGACY") {
  return {
    MANUAL: "직접 등록",
    IMPORT: "엑셀 등록",
    LEGACY: "기존 입고"
  }[origin];
}

export function receivingStatusLabel(status: "ACTIVE" | "CANCELLED") {
  return status === "ACTIVE" ? "정상" : "취소";
}
