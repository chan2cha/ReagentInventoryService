import { describe, expect, it } from "vitest";
import { inclusiveDateRange, inclusiveDateRangeError } from "./date";

describe("inclusiveDateRange", () => {
  it("builds inclusive date-only and Korean calendar ranges", () => {
    expect(inclusiveDateRange({ from: "2026-09-01", to: "2026-09-01" })).toEqual({
      gte: new Date("2026-09-01T00:00:00.000Z"),
      lt: new Date("2026-09-02T00:00:00.000Z")
    });
    expect(inclusiveDateRange({ from: "2026-09-01", to: "2026-09-01" }, "Asia/Seoul")).toEqual({
      gte: new Date("2026-08-31T15:00:00.000Z"),
      lt: new Date("2026-09-01T15:00:00.000Z")
    });
  });

  it("rejects invalid or reversed dates", () => {
    expect(() => inclusiveDateRange({ from: "2026-02-30" })).toThrow("DATE_FILTER_FROM_INVALID");
    expect(() => inclusiveDateRange({ from: "2026-09-02", to: "2026-09-01" })).toThrow("DATE_FILTER_RANGE_INVALID");
    expect(inclusiveDateRangeError("2026-09-02", "2026-09-01")).toBe("종료일은 시작일과 같거나 이후여야 합니다.");
  });
});
