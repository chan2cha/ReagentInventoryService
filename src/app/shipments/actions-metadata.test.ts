import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  requireRole: vi.fn(),
  processShipment: vi.fn(),
  updateShipmentMemo: vi.fn(),
  revalidatePath: vi.fn()
}));

vi.mock("@/lib/auth", () => ({ requireRole: mocks.requireRole }));
vi.mock("@/lib/prisma", () => ({ prisma: { kind: "test-db" } }));
vi.mock("@/services/shipment-service", () => ({
  processShipment: mocks.processShipment,
  reverseShipment: vi.fn(),
  updateShipmentMemo: mocks.updateShipmentMemo
}));
vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidatePath }));

import { confirmShipment, updateShipment } from "./actions";
import { redirectWithFlash } from "@/lib/flash-message";

describe("shipment metadata update action", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.requireRole.mockResolvedValue({ id: "user-1" });
  });

  it("updates the actual shipment date, memo and order image together", async () => {
    const data = new FormData();
    data.set("shipmentId", "shipment-1");
    data.set("shipmentDate", "2026-09-01");
    data.set("memo", "출고 메모 수정");
    data.set("image", new File([
      new Uint8Array([0xff, 0xd8, 0xff])
    ], "주문서.jpg", { type: "image/jpeg" }));

    try { await updateShipment(data); } catch { /* expected Next.js redirect */ }

    expect(mocks.updateShipmentMemo).toHaveBeenCalledWith(
      { kind: "test-db" },
      "shipment-1",
      "user-1",
      "출고 메모 수정",
      expect.objectContaining({ fileName: "주문서.jpg", byteSize: 3 }),
      "2026-09-01"
    );
  });

  it("forwards item corrections and the existing allocation snapshot", async () => {
    const data = new FormData();
    data.set("shipmentId", "shipment-1");
    data.set("shipmentDate", "2026-09-01");
    data.set("shipmentItemsSnapshot", "existing");
    data.set("correctionOrderItemId", "item-2");
    data.set("correctionStockId", "lot-2:SAMPLE");
    data.set("correctionQuantity", "3");
    try { await updateShipment(data); } catch { /* expected Next.js redirect */ }
    expect(mocks.updateShipmentMemo).toHaveBeenCalledWith({ kind: "test-db" }, "shipment-1", "user-1", null, undefined, "2026-09-01", {
      snapshot: "existing", allocations: [{ orderItemId: "item-2", lotId: "lot-2", warehouse: "SAMPLE", quantity: 3 }]
    });
  });

  it("forwards the selected actual shipment date separately from the registration clock", async () => {
    mocks.processShipment.mockResolvedValue({ shortageOrder: null });
    const data = new FormData();
    data.set("orderId", "order-1");
    data.set("shipmentDate", "2026-09-01");
    data.set("shipmentWarehouse", "FINISHED_GOODS");
    data.set("lotId", "lot-1");
    data.set("warehouse", "FINISHED_GOODS");
    data.set("quantity", "2");

    try { await confirmShipment(data); } catch { /* expected Next.js redirect */ }

    expect(mocks.processShipment).toHaveBeenCalledWith(
      { kind: "test-db" }, "order-1", "user-1", undefined,
      [{ lotId: "lot-1", warehouse: "FINISHED_GOODS", quantity: 2 }], undefined, "2026-09-01", 0
    );
  });

  it("rejects LOT quantities from a warehouse outside the explicit shipment selection", async () => {
    const data = new FormData();
    data.set("orderId", "order-1");
    data.set("shipmentDate", "2026-09-01");
    data.set("shipmentWarehouse", "SAMPLE");
    data.set("lotId", "lot-1");
    data.set("warehouse", "FINISHED_GOODS");
    data.set("quantity", "2");

    try { await confirmShipment(data); } catch { /* expected Next.js redirect */ }

    expect(mocks.processShipment).not.toHaveBeenCalled();
    expect(redirectWithFlash).toHaveBeenCalledWith("/shipments", "error", "선택한 출고 창고와 LOT 배정 창고가 일치하지 않습니다.");
  });

  it("forwards independently selected warehouse allocations for different order items", async () => {
    mocks.processShipment.mockResolvedValue({ shortageOrder: null });
    const data = new FormData();
    data.set("shortageRevision", "4");
    data.set("orderId", "order-1");
    data.set("shipmentDate", "2026-09-01");
    for (const [itemId, lotId, warehouse] of [["item-1", "lot-1", "FINISHED_GOODS"], ["item-2", "lot-2", "SAMPLE"]]) {
      data.append("shipmentItemId", itemId);
      data.append("shipmentItemWarehouse", warehouse);
      data.append("allocationItemId", itemId);
      data.append("lotId", lotId);
      data.append("warehouse", warehouse);
      data.append("quantity", "2");
    }

    try { await confirmShipment(data); } catch { /* expected Next.js redirect */ }

    expect(mocks.processShipment).toHaveBeenCalledWith({ kind: "test-db" }, "order-1", "user-1", undefined, [
      { lotId: "lot-1", warehouse: "FINISHED_GOODS", quantity: 2, orderItemId: "item-1" },
      { lotId: "lot-2", warehouse: "SAMPLE", quantity: 2, orderItemId: "item-2" }
    ], undefined, "2026-09-01", 4);
  });

  it("rejects an allocation to a warehouse selected for a different item", async () => {
    const data = new FormData();
    data.set("orderId", "order-1");
    data.set("shipmentDate", "2026-09-01");
    data.append("shipmentItemId", "item-1");
    data.append("shipmentItemWarehouse", "FINISHED_GOODS");
    data.append("shipmentItemId", "item-2");
    data.append("shipmentItemWarehouse", "SAMPLE");
    data.set("allocationItemId", "item-1");
    data.set("lotId", "lot-1");
    data.set("warehouse", "SAMPLE");
    data.set("quantity", "2");

    try { await confirmShipment(data); } catch { /* expected Next.js redirect */ }

    expect(mocks.processShipment).not.toHaveBeenCalled();
    expect(redirectWithFlash).toHaveBeenCalledWith("/shipments", "error", "품목별 선택한 출고 창고와 LOT 배정 창고가 일치하지 않습니다.");
  });
});
