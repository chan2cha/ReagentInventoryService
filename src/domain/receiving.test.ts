import { describe, expect, it } from "vitest";
import { receivingHistoryFlags } from "./receiving";

describe("receiving history", () => {
  it("does not lock a new receipt because of older LOT activity", () => {
    const receivedAt = new Date("2026-08-15T09:00:00.000Z");

    expect(receivingHistoryFlags(receivedAt, [
      { createdAt: new Date("2026-08-01T09:00:00.000Z"), refType: "SHIPMENT" },
      { createdAt: receivedAt, refType: "RECEIVING" }
    ])).toEqual({
      hasAnyOperationalHistory: true,
      hasSubsequentOperationalHistory: false
    });
  });

  it("locks inventory correction after a later operational movement", () => {
    const receivedAt = new Date("2026-08-15T09:00:00.000Z");

    expect(receivingHistoryFlags(receivedAt, [
      { createdAt: receivedAt, refType: "RECEIVING" },
      { createdAt: new Date("2026-08-15T10:00:00.000Z"), refType: "STOCK_ADJUSTMENT" },
      { createdAt: new Date("2026-08-15T11:00:00.000Z"), refType: "RECEIVING_CORRECTION" }
    ])).toEqual({
      hasAnyOperationalHistory: true,
      hasSubsequentOperationalHistory: true
    });
  });
});
