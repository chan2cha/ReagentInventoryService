export const MANUAL_SHIPMENT_DESCRIPTION = "수동 LOT 배정 출고";
export const AUTOMATIC_SHIPMENT_DESCRIPTION = "유통기한 빠른 순 자동 출고";

export function shipmentMemoText(memo: string | null | undefined, replacementNo?: string) {
  if (!memo?.trim()) return null;
  for (const description of [MANUAL_SHIPMENT_DESCRIPTION, AUTOMATIC_SHIPMENT_DESCRIPTION]) {
    if (memo === description) return null;
    const memoPrefix = `${description} / 메모: `;
    if (memo.startsWith(memoPrefix)) return memo.slice(memoPrefix.length).trim() || null;
    const cancellationPrefix = `${description} / `;
    if (memo.startsWith(`${cancellationPrefix}출고 취소: `)) return memo.slice(cancellationPrefix.length);
  }
  if (replacementNo && memo === `${replacementNo} 교환 출고`) return null;
  return memo;
}
