import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  runSerializableTransaction: vi.fn(),
  shipmentItemFindUnique: vi.fn(),
  shipmentItemUpdate: vi.fn(),
  warehouseFindMany: vi.fn(),
  replacementFindUnique: vi.fn(),
  replacementFindFirst: vi.fn(),
  replacementCreate: vi.fn(),
  replacementUpdate: vi.fn(),
  replacementDelete: vi.fn(),
  replacementPolicyFindUniqueOrThrow: vi.fn(),
  warehouseStockFindMany: vi.fn(),
  warehouseStockUpdateMany: vi.fn(),
  shipmentCreate: vi.fn(),
  shipmentItemCreateMany: vi.fn(),
  stockMovementCreateMany: vi.fn(),
  auditLogCreate: vi.fn()
}));

vi.mock("../lib/transaction", () => ({
  RetryableTransactionError: class RetryableTransactionError extends Error {},
  runSerializableTransaction: mocks.runSerializableTransaction
}));

import {
  completeReplacement,
  deleteDefectReplacement,
  registerDefectReplacement,
  updateDefectReplacement
} from "./replacement-service";

describe("registerDefectReplacement", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.runSerializableTransaction.mockImplementation(async (_db, callback) => callback({
      shipmentItem: { findUnique: mocks.shipmentItemFindUnique, update: mocks.shipmentItemUpdate },
      replacement: {
        findUnique: mocks.replacementFindUnique,
        findFirst: mocks.replacementFindFirst,
        create: mocks.replacementCreate,
        update: mocks.replacementUpdate,
        delete: mocks.replacementDelete
      },
      auditLog: { create: mocks.auditLogCreate }
    }));
    mocks.shipmentItemFindUnique.mockResolvedValue({
      id: "shipment-item-1",
      quantity: 3,
      shipment: { status: "SHIPPED", purpose: "ORDER" },
      replacementReservedQuantity: 0, expiryReviewedQuantity: 0, replacements: []
    });
    mocks.replacementFindFirst.mockResolvedValue(null);
    mocks.replacementCreate.mockResolvedValue({ id: "replacement-1" });
    mocks.replacementFindUnique.mockResolvedValue({
      id: "replacement-1",
      replacementNo: "REP-20260723-001",
      origin: "PRODUCT_DEFECT",
      status: "CONFIRMED",
      replacementShipmentId: null
    });
    mocks.replacementUpdate.mockResolvedValue({ id: "replacement-1" });
    mocks.replacementDelete.mockResolvedValue({ id: "replacement-1" });
    mocks.auditLogCreate.mockResolvedValue({});
  });

  it("records a product-defect replacement for an existing shipped item", async () => {
    await registerDefectReplacement({} as never, {
      shipmentItemId: "shipment-item-1",
      quantity: 2,
      reason: "포장 파손",
      actorId: "admin-1",
      now: new Date("2026-07-23T00:00:00.000Z")
    });

    expect(mocks.replacementCreate).toHaveBeenCalledWith({
      data: expect.objectContaining({
        replacementNo: "REP-20260723-001",
        originalShipmentItemId: "shipment-item-1",
        confirmedQuantity: 2,
        origin: "PRODUCT_DEFECT",
        reason: "포장 파손",
        status: "CONFIRMED",
        createdBy: "admin-1"
      })
    });
  });

  it("requires a defect reason before creating the replacement", async () => {
    await expect(registerDefectReplacement({} as never, {
      shipmentItemId: "shipment-item-1",
      quantity: 1,
      reason: "  ",
      actorId: "admin-1"
    })).rejects.toThrow("REPLACEMENT_REASON_REQUIRED");

    expect(mocks.runSerializableTransaction).not.toHaveBeenCalled();
  });
});

describe("product-defect replacement management", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.runSerializableTransaction.mockImplementation(async (_db, callback) => callback({
      shipmentItem: { findUnique: mocks.shipmentItemFindUnique, update: mocks.shipmentItemUpdate },
      replacement: {
        findUnique: mocks.replacementFindUnique,
        update: mocks.replacementUpdate,
        delete: mocks.replacementDelete
      },
      auditLog: { create: mocks.auditLogCreate }
    }));
    mocks.replacementFindUnique.mockResolvedValue({
      id: "replacement-1",
      replacementNo: "REP-20260723-001",
      origin: "PRODUCT_DEFECT",
      status: "CONFIRMED",
      originalShipmentItemId: "shipment-item-1", confirmedQuantity: 2,
      replacementShipmentId: null
    });
    mocks.shipmentItemFindUnique.mockResolvedValue({
      id: "shipment-item-2",
      quantity: 5,
      shipment: { status: "SHIPPED", purpose: "ORDER" },
      replacementReservedQuantity: 0, expiryReviewedQuantity: 0, replacements: []
    });
    mocks.replacementUpdate.mockResolvedValue({ id: "replacement-1" });
    mocks.replacementDelete.mockResolvedValue({ id: "replacement-1" });
    mocks.auditLogCreate.mockResolvedValue({});
  });

  it("updates the original shipment item, quantity and defect reason before completion", async () => {
    await updateDefectReplacement({} as never, {
      replacementId: "replacement-1",
      shipmentItemId: "shipment-item-2",
      quantity: 4,
      reason: "용기 균열",
      actorId: "admin-1"
    });

    expect(mocks.replacementUpdate).toHaveBeenCalledWith({
      where: { id: "replacement-1" },
      data: {
        originalShipmentItemId: "shipment-item-2",
        confirmedQuantity: 4,
        reason: "용기 균열"
      }
    });
    expect(mocks.auditLogCreate).toHaveBeenCalledWith({ data: expect.objectContaining({
      action: "REPLACEMENT_UPDATE",
      entityId: "replacement-1",
      actorId: "admin-1"
    }) });
  });

  it("keeps pending defect management restricted while permitting expiry quantity correction", async () => {
    await expect(updateDefectReplacement({} as never, { replacementId: "replacement-1", shipmentItemId: "shipment-item-2", quantity: 2, reason: "하자", actorId: "manager", allowDefect: false })).rejects.toThrow("FORBIDDEN");
    expect(mocks.shipmentItemUpdate).not.toHaveBeenCalled();
    mocks.replacementFindUnique.mockResolvedValue({ id: "replacement-1", replacementNo: "REP-001", origin: "EXPIRY", status: "CONFIRMED", originalShipmentItemId: "shipment-item-2", confirmedQuantity: 2, replacementShipmentId: null });
    mocks.shipmentItemFindUnique.mockResolvedValue({ id: "shipment-item-2", quantity: 5, replacementReservedQuantity: 2, expiryReviewedQuantity: 2, shipment: { status: "SHIPPED", purpose: "ORDER" }, replacements: [] });
    await updateDefectReplacement({} as never, { replacementId: "replacement-1", shipmentItemId: "shipment-item-2", quantity: 3, reason: "", actorId: "manager", allowDefect: false });
    expect(mocks.replacementUpdate).toHaveBeenCalledWith({ where: { id: "replacement-1" }, data: expect.objectContaining({ confirmedQuantity: 3 }) });
  });

  it("deletes a confirmed defect replacement and records the reason", async () => {
    await deleteDefectReplacement({} as never, {
      replacementId: "replacement-1",
      reason: "중복 등록",
      actorId: "admin-1"
    });

    expect(mocks.replacementUpdate).toHaveBeenCalledWith({ where: { id: "replacement-1" }, data: expect.objectContaining({ status: "CANCELLED", cancellationReason: "중복 등록" }) });
    expect(mocks.auditLogCreate).toHaveBeenCalledWith({ data: expect.objectContaining({
      action: "REPLACEMENT_CANCEL",
      description: expect.stringContaining("중복 등록")
    }) });
  });

  it("does not update or delete a completed replacement", async () => {
    mocks.replacementFindUnique.mockResolvedValue({
      id: "replacement-1",
      replacementNo: "REP-20260723-001",
      origin: "PRODUCT_DEFECT",
      status: "COMPLETED",
      replacementShipmentId: "shipment-2"
    });

    await expect(updateDefectReplacement({} as never, {
      replacementId: "replacement-1",
      shipmentItemId: "shipment-item-2",
      quantity: 1,
      reason: "용기 균열",
      actorId: "admin-1"
    })).rejects.toThrow("REPLACEMENT_NOT_EDITABLE");
    await expect(deleteDefectReplacement({} as never, {
      replacementId: "replacement-1",
      reason: "삭제 요청",
      actorId: "admin-1"
    })).rejects.toThrow("REPLACEMENT_NOT_EDITABLE");

    expect(mocks.replacementUpdate).not.toHaveBeenCalled();
    expect(mocks.replacementDelete).not.toHaveBeenCalled();
  });
});

describe("completeReplacement product-defect expiration policy", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.runSerializableTransaction.mockImplementation(async (_db, callback) => callback({
      replacement: {
        findUnique: mocks.replacementFindUnique,
        update: mocks.replacementUpdate
      },
      replacementPolicy: { findUniqueOrThrow: mocks.replacementPolicyFindUniqueOrThrow },
      warehouse: { findMany: mocks.warehouseFindMany },
      warehouseStock: {
        findMany: mocks.warehouseStockFindMany,
        updateMany: mocks.warehouseStockUpdateMany
      },
      shipment: { create: mocks.shipmentCreate },
      shipmentItem: { createMany: mocks.shipmentItemCreateMany },
      stockMovement: { createMany: mocks.stockMovementCreateMany },
      auditLog: { create: mocks.auditLogCreate }
    }));
    mocks.replacementFindUnique.mockResolvedValue({
      id: "replacement-1",
      replacementNo: "REP-20260723-001",
      origin: "PRODUCT_DEFECT",
      status: "CONFIRMED",
      confirmedQuantity: 2,
      originalShipmentItem: {
        allergenId: "allergen-1",
        shipment: { orderId: "order-1", status: "SHIPPED", purpose: "ORDER", shipmentDate: new Date("2026-09-08") },
        reagentLot: { allergen: { id: "allergen-1" } }
      }
    });
    mocks.warehouseStockFindMany.mockResolvedValue([{
      reagentLotId: "lot-valid", warehouse: "FINISHED_GOODS",
      quantity: 2,
      reagentLot: { expirationDate: new Date("2026-09-10T00:00:00.000Z"), lotNo: "LOT-VALID" }
    }]);
    mocks.warehouseStockUpdateMany.mockResolvedValue({ count: 1 });
    mocks.warehouseFindMany.mockResolvedValue([{ code: "FINISHED_GOODS" }]);
    mocks.shipmentCreate.mockResolvedValue({ id: "replacement-shipment-1" });
    mocks.shipmentItemCreateMany.mockResolvedValue({ count: 1 });
    mocks.stockMovementCreateMany.mockResolvedValue({ count: 1 });
    mocks.replacementUpdate.mockResolvedValue({ id: "replacement-1", status: "COMPLETED" });
    mocks.auditLogCreate.mockResolvedValue({});
  });

  it("ships product-defect replacements with the actual shipment date as the minimum expiry", async () => {
    await completeReplacement({} as never, {
      replacementId: "replacement-1",
      disposition: "NOT_COLLECTED",
      actorId: "admin-1",
      now: new Date("2026-09-09T00:00:00.000Z")
    });

    expect(mocks.replacementPolicyFindUniqueOrThrow).not.toHaveBeenCalled();
    const findLotFilter = mocks.warehouseStockFindMany.mock.calls[0]?.[0].where.reagentLot.is;
    const updateLotFilter = mocks.warehouseStockUpdateMany.mock.calls[0]?.[0].where.reagentLot.is;
    expect(findLotFilter).toEqual(expect.objectContaining({
      allergenId: "allergen-1",
      isActive: true
    }));
    expect(findLotFilter.expirationDate).toEqual({ gte: new Date("2026-09-09") });
    expect(updateLotFilter.expirationDate).toEqual({ gte: new Date("2026-09-09") });
    expect(mocks.replacementUpdate).toHaveBeenCalledWith({
      where: { id: "replacement-1" },
      data: expect.objectContaining({ status: "COMPLETED" })
    });
  });
});
