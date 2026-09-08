import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ count: vi.fn(), findMany: vi.fn() }));

vi.mock("@/lib/prisma", () => ({
  prisma: { auditLog: { count: mocks.count, findMany: mocks.findMany } }
}));

import { getAuditRows } from "./audit-data";

describe("getAuditRows date filtering", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.count.mockResolvedValue(0);
    mocks.findMany.mockResolvedValue([]);
  });

  it("filters processing timestamps by an inclusive Korean date", async () => {
    await getAuditRows(1, "", "ALL", "2026-09-08", "2026-09-08");

    expect(mocks.count).toHaveBeenCalledWith({ where: { createdAt: {
      gte: new Date("2026-09-07T15:00:00.000Z"),
      lt: new Date("2026-09-08T15:00:00.000Z")
    } } });
  });
});
