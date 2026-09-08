import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ count: vi.fn(), findMany: vi.fn() }));

vi.mock("@/lib/prisma", () => ({
  prisma: { user: { count: mocks.count, findMany: mocks.findMany } }
}));

import { getUserRows } from "./user-data";

describe("getUserRows date filtering", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.count.mockResolvedValue(0);
    mocks.findMany.mockResolvedValue([]);
  });

  it("filters registration timestamps by an inclusive Korean date", async () => {
    await getUserRows(1, "", "ALL", "2026-09-08", "2026-09-08");

    expect(mocks.count).toHaveBeenCalledWith({ where: { createdAt: {
      gte: new Date("2026-09-07T15:00:00.000Z"),
      lt: new Date("2026-09-08T15:00:00.000Z")
    } } });
  });
});
