import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  count: vi.fn(),
  findMany: vi.fn()
}));

vi.mock("@/lib/prisma", () => ({
  prisma: {
    receiving: {
      count: mocks.count,
      findMany: mocks.findMany
    }
  }
}));

import { getReceivingRows } from "./receiving-data";

describe("getReceivingRows selected-column search", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.count.mockResolvedValue(0);
    mocks.findMany.mockResolvedValue([]);
  });

  it("uses the shared predicate for the selected creator column", async () => {
    await getReceivingRows(1, {
      q: "입고 담당자",
      searchBy: "creator"
    });

    const expectedWhere = {
      creator: {
        is: {
          name: { contains: "입고 담당자", mode: "insensitive" }
        }
      }
    };
    expect(mocks.count).toHaveBeenCalledWith({ where: expectedWhere });
    expect(mocks.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: expectedWhere }));
  });

  it("filters the inclusive date-only receiving range", async () => {
    await getReceivingRows(1, { from: "2026-09-08", to: "2026-09-08" });

    expect(mocks.count).toHaveBeenCalledWith({ where: { receivedDate: {
      gte: new Date("2026-09-08T00:00:00.000Z"),
      lt: new Date("2026-09-09T00:00:00.000Z")
    } } });
  });
});
