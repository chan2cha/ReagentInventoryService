import { describe, expect, it } from "vitest";
import { mergeSetRows } from "./order-sets";

const items = [{ allergenId: "A", quantity: 2 }, { allergenId: "B", quantity: 1 }];

describe("mergeSetRows", () => {
  it("adds multiple bundles to existing quantities and preserves unrelated edits", () => {
    const original = [
      { rowId: 1, allergenId: "A", quantity: "1" },
      { rowId: 2, allergenId: "C", quantity: "4" },
      { rowId: 3, allergenId: "", quantity: "" }
    ];
    const result = mergeSetRows(original, items, 3, 4);
    expect(result.rows).toEqual([
      { rowId: 1, allergenId: "A", quantity: "7" },
      original[1],
      { rowId: 4, allergenId: "B", quantity: "3" }
    ]);
    expect(original[0].quantity).toBe("1");
    expect(mergeSetRows(result.rows, items, 1, result.nextRowId).rows.map(row => row.quantity))
      .toEqual(["9", "4", "4"]);
  });

  it("rejects invalid or overflowing totals without changing a partial order", () => {
    const rows = [{ rowId: 1, allergenId: "B", quantity: "2147483647" }];
    for (const count of [0, 1, 1.5, 2147483647]) {
      expect(() => mergeSetRows(rows, items, count, 2)).toThrow();
      expect(rows).toEqual([{ rowId: 1, allergenId: "B", quantity: "2147483647" }]);
    }
  });
});
