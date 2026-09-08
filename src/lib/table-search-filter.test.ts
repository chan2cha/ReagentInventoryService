import { describe, expect, it } from "vitest";
import {
  buildTableSearchWhere,
  matchesTableSearchColumn,
  normalizeTableSearchColumn,
  tableSearchColumnOptions
} from "./table-search-filter";

const columns = [
  { label: "이름", value: "name", where: (query: string) => ({ name: { contains: query } }) },
  { label: "코드", value: "code", where: (query: string) => ({ code: { contains: query } }) }
];
const options = tableSearchColumnOptions(columns);

describe("table-search-filter", () => {
  it("builds one predicate for a selected column and OR predicates for all columns", () => {
    expect(buildTableSearchWhere<{ name?: object; code?: object }>(" EGG ", "code", columns)).toEqual({ code: { contains: "EGG" } });
    expect(buildTableSearchWhere<{ name?: object; code?: object }>("EGG", "ALL", columns)).toEqual({ OR: [
      { name: { contains: "EGG" } },
      { code: { contains: "EGG" } }
    ] });
  });

  it("falls back to all columns for missing or invalid URL values", () => {
    expect(normalizeTableSearchColumn(undefined, options)).toBe("ALL");
    expect(normalizeTableSearchColumn("unknown", options)).toBe("ALL");
    expect(normalizeTableSearchColumn("name", options)).toBe("name");
  });

  it("uses the same selected-column behavior for sample rows", () => {
    const values = { name: "난백", code: "EGG-01" };
    expect(matchesTableSearchColumn("egg", "code", values)).toBe(true);
    expect(matchesTableSearchColumn("egg", "name", values)).toBe(false);
    expect(matchesTableSearchColumn("난백", "ALL", values)).toBe(true);
  });
});
