import { normalizeOrderItems, type NormalizedOrderItemInput } from "./order-items";

export type OrderSetSummary = {
  id: string;
  name: string;
  items: (NormalizedOrderItemInput & { allergen: { code: string; name: string } })[];
};

type Row = { rowId: number; allergenId: string; quantity: string };

export function mergeSetRows(rows: Row[], items: NormalizedOrderItemInput[], count: number, nextRowId: number) {
  if (!Number.isSafeInteger(count) || count < 1) throw new Error("ORDER_ITEM_QUANTITY_INVALID");
  const additions = normalizeOrderItems(items.map(item => ({
    allergenId: item.allergenId, quantity: String(item.quantity * count)
  })));
  const result = rows.filter(row => row.allergenId || row.quantity).map(row => ({ ...row }));
  for (const addition of additions) {
    const row = result.find(item => item.allergenId === addition.allergenId);
    if (row) {
      const inputs = [{ allergenId: addition.allergenId, quantity: String(addition.quantity) }];
      if (row.quantity) inputs.push(row);
      row.quantity = String(normalizeOrderItems(inputs)[0].quantity);
    } else {
      result.push({ rowId: nextRowId++, allergenId: addition.allergenId, quantity: String(addition.quantity) });
    }
  }
  return { rows: result, nextRowId };
}
