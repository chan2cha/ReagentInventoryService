import type { PrismaClient } from "@prisma/client";
import { describe, expect, it, vi } from "vitest";
import { registerReceiving, updateReceivingRecord, voidReceivingRecord } from "./receiving-service";

function transactionDatabase(tx: object) {
  return {
    $transaction: vi.fn((operation: (client: object) => unknown) => operation(tx))
  } as unknown as PrismaClient;
}

function existingLot() {
  return {
    id: "lot-1",
    allergenId: "allergen-1",
    lotNo: "LOT-001",
    expirationDate: new Date("2027-12-31T00:00:00.000Z"),
    receivedDate: new Date("2026-08-01T00:00:00.000Z"),
    initialQuantity: 10,
    memo: null,
    isActive: true,
    createdAt: new Date(),
    updatedAt: new Date()
  };
}

const registerInput = {
  actorId: "user-1",
  allergenId: "allergen-1",
  expirationDate: new Date("2027-12-31T00:00:00.000Z"),
  lotNo: "LOT-001",
  memo: "두 번째 입고",
  origin: "MANUAL" as const,
  quantity: 4,
  receivedDate: new Date("2026-08-15T00:00:00.000Z"),
  warehouse: "FINISHED_GOODS"
};

const receiptCreatedAt = new Date("2026-08-15T09:00:00.000Z");
const initialMovementAt = new Date("2026-08-15T09:00:00.000Z");

describe("receiving service", () => {
  it("adds a separate receiving record when the same LOT is received again", async () => {
    const lot = existingLot();
    const tx = {
      reagentLot: {
        upsert: vi.fn().mockResolvedValue({ ...lot, initialQuantity: 14 }),
        update: vi.fn()
      },
      receiving: { create: vi.fn().mockResolvedValue({ id: "receiving-2" }) },
      warehouseStock: { upsert: vi.fn().mockResolvedValue({}) },
      stockMovement: { create: vi.fn().mockResolvedValue({}) }
    };

    await expect(registerReceiving(tx as never, registerInput)).resolves.toEqual({ id: "receiving-2" });
    expect(tx.reagentLot.upsert).toHaveBeenCalledWith({
      where: { allergenId_lotNo_expirationDate: {
        allergenId: "allergen-1",
        lotNo: "LOT-001",
        expirationDate: registerInput.expirationDate
      } },
      create: expect.objectContaining({
        allergenId: "allergen-1",
        initialQuantity: 4
      }),
      update: {
        initialQuantity: { increment: 4 },
        isActive: true
      }
    });
    expect(tx.reagentLot.update).not.toHaveBeenCalled();
    expect(tx.receiving.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ reagentLotId: "lot-1", quantity: 4, createdBy: "user-1" })
    });
    expect(tx.warehouseStock.upsert).toHaveBeenCalledWith(expect.objectContaining({
      update: { quantity: { increment: 4 } }
    }));
    expect(tx.stockMovement.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        refType: "RECEIVING",
        refId: "receiving-2",
        reagentLotId: "lot-1",
        quantity: 4
      })
    });
  });

  it("registers a receipt whose expiration date is before its receiving date", async () => {
    const expiredInput = {
      ...registerInput,
      lotNo: "test",
      expirationDate: new Date("2025-08-15T00:00:00.000Z")
    };
    const tx = {
      reagentLot: {
        upsert: vi.fn().mockResolvedValue({
          ...existingLot(),
          lotNo: expiredInput.lotNo,
          expirationDate: expiredInput.expirationDate,
          receivedDate: expiredInput.receivedDate
        }),
        update: vi.fn()
      },
      receiving: { create: vi.fn().mockResolvedValue({ id: "receiving-expired" }) },
      warehouseStock: { upsert: vi.fn().mockResolvedValue({}) },
      stockMovement: { create: vi.fn().mockResolvedValue({}) }
    };

    await expect(registerReceiving(tx as never, expiredInput))
      .resolves.toEqual({ id: "receiving-expired" });
    expect(tx.reagentLot.upsert).toHaveBeenCalledWith(expect.objectContaining({
      where: { allergenId_lotNo_expirationDate: {
        allergenId: expiredInput.allergenId,
        lotNo: "test",
        expirationDate: expiredInput.expirationDate
      } }
    }));
  });

  it("records a quantity correction as an immutable adjustment", async () => {
    const lot = {
      ...existingLot(),
      stockMovements: [{ createdAt: initialMovementAt, refType: "RECEIVING" }],
      _count: { receivings: 1, shipmentItems: 0 }
    };
    const tx = {
      receiving: {
        findUnique: vi.fn().mockResolvedValue({
          id: "receiving-1",
          reagentLotId: "lot-1",
          warehouse: "FINISHED_GOODS",
          quantity: 10,
          receivedDate: lot.receivedDate,
          createdAt: receiptCreatedAt,
          status: "ACTIVE",
          reagentLot: lot
        }),
        update: vi.fn().mockResolvedValue({}),
        aggregate: vi.fn().mockResolvedValue({
          _min: { receivedDate: lot.receivedDate },
          _sum: { quantity: 8 }
        })
      },
      reagentLot: { findUnique: vi.fn(), update: vi.fn().mockResolvedValue({}) },
      warehouseStock: { updateMany: vi.fn().mockResolvedValue({ count: 1 }), upsert: vi.fn() },
      stockMovement: {
        create: vi.fn().mockResolvedValue({}),
        updateMany: vi.fn().mockResolvedValue({ count: 1 })
      },
      auditLog: { create: vi.fn().mockResolvedValue({}) }
    };

    await updateReceivingRecord(transactionDatabase(tx), {
      ...registerInput,
      receivingId: "receiving-1",
      quantity: 8
    });

    expect(tx.warehouseStock.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      data: { quantity: { decrement: 2 } }
    }));
    expect(tx.stockMovement.create).toHaveBeenCalledWith({ data: expect.objectContaining({
      type: "ADJUST",
      quantity: -2,
      reason: "두 번째 입고",
      refType: "RECEIVING_CORRECTION",
      refId: "receiving-1"
    }) });
    expect(tx.stockMovement.updateMany).toHaveBeenCalledWith({
      where: {
        type: "IN",
        refId: "receiving-1",
        refType: { in: ["RECEIVING", "RECEIVING_IMPORT"] }
      },
      data: { reason: "두 번째 입고" }
    });
    expect(tx.stockMovement.updateMany).toHaveBeenCalledWith({
      where: {
        type: "ADJUST",
        refId: "receiving-1",
        refType: "RECEIVING_CORRECTION"
      },
      data: { reason: "두 번째 입고" }
    });
    expect(tx.auditLog.create).toHaveBeenCalledWith({ data: expect.objectContaining({ action: "RECEIVING_UPDATE" }) });
  });

  it("blocks inventory edits after an operational stock movement", async () => {
    const lot = {
      ...existingLot(),
      stockMovements: [
        { createdAt: initialMovementAt, refType: "RECEIVING" },
        { createdAt: new Date("2026-08-15T10:00:00.000Z"), refType: "STOCK_ADJUSTMENT" }
      ],
      _count: { receivings: 1, shipmentItems: 0 }
    };
    const tx = {
      receiving: { findUnique: vi.fn().mockResolvedValue({
        id: "receiving-1",
        reagentLotId: "lot-1",
        warehouse: "FINISHED_GOODS",
        quantity: 10,
        receivedDate: lot.receivedDate,
        createdAt: receiptCreatedAt,
        status: "ACTIVE",
        reagentLot: lot
      }) },
      warehouseStock: { updateMany: vi.fn() }
    };

    await expect(updateReceivingRecord(transactionDatabase(tx), {
      ...registerInput,
      receivingId: "receiving-1",
      quantity: 8
    })).rejects.toThrow("RECEIVING_INVENTORY_LOCKED");
    expect(tx.warehouseStock.updateMany).not.toHaveBeenCalled();
  });

  it("moves one repeated receipt to a corrected LOT when it has no later activity", async () => {
    const lot = {
      ...existingLot(),
      stockMovements: [
        { createdAt: new Date("2026-08-01T09:00:00.000Z"), refType: "SHIPMENT" },
        { createdAt: initialMovementAt, refType: "RECEIVING" }
      ],
      _count: { receivings: 2, shipmentItems: 1 }
    };
    const targetLot = {
      ...existingLot(),
      id: "lot-2",
      lotNo: "LOT-002",
      initialQuantity: 0,
      isActive: false
    };
    const tx = {
      receiving: {
        findUnique: vi.fn().mockResolvedValue({
          id: "receiving-1",
          reagentLotId: "lot-1",
          warehouse: "FINISHED_GOODS",
          quantity: 10,
          receivedDate: lot.receivedDate,
          createdAt: receiptCreatedAt,
          status: "ACTIVE",
          reagentLot: lot
        }),
        update: vi.fn().mockResolvedValue({}),
        aggregate: vi.fn()
          .mockResolvedValueOnce({
            _min: { receivedDate: new Date("2026-08-01T00:00:00.000Z") },
            _sum: { quantity: 4 }
          })
          .mockResolvedValueOnce({
            _min: { receivedDate: registerInput.receivedDate },
            _sum: { quantity: 10 }
          })
      },
      reagentLot: {
        findUnique: vi.fn().mockResolvedValue(null),
        create: vi.fn().mockResolvedValue(targetLot),
        update: vi.fn().mockResolvedValue({})
      },
      warehouseStock: {
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
        upsert: vi.fn().mockResolvedValue({})
      },
      stockMovement: {
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
        create: vi.fn()
      },
      auditLog: { create: vi.fn().mockResolvedValue({}) }
    };

    await updateReceivingRecord(transactionDatabase(tx), {
      ...registerInput,
      receivingId: "receiving-1",
      lotNo: "LOT-002",
      quantity: 10
    });

    expect(tx.reagentLot.create).toHaveBeenCalledWith({ data: expect.objectContaining({
      lotNo: "LOT-002",
      initialQuantity: 0,
      isActive: false
    }) });
    expect(tx.warehouseStock.updateMany).toHaveBeenCalledWith({
      where: {
        reagentLotId: "lot-1",
        warehouse: "FINISHED_GOODS",
        quantity: { gte: 10 }
      },
      data: { quantity: { decrement: 10 } }
    });
    expect(tx.warehouseStock.upsert).toHaveBeenCalledWith(expect.objectContaining({
      create: expect.objectContaining({ reagentLotId: "lot-2", quantity: 10 })
    }));
    expect(tx.stockMovement.updateMany).toHaveBeenCalledWith({
      where: { refId: "receiving-1", refType: { startsWith: "RECEIVING" } },
      data: { reagentLotId: "lot-2" }
    });
    expect(tx.receiving.update).toHaveBeenCalledWith({
      where: { id: "receiving-1" },
      data: expect.objectContaining({ reagentLotId: "lot-2", quantity: 10 })
    });
    expect(tx.reagentLot.update).toHaveBeenCalledWith({
      where: { id: "lot-1" },
      data: expect.objectContaining({ initialQuantity: 4, isActive: true })
    });
    expect(tx.reagentLot.update).toHaveBeenCalledWith({
      where: { id: "lot-2" },
      data: expect.objectContaining({ initialQuantity: 10, isActive: true })
    });
  });

  it("soft-cancels an unused receipt and preserves an audit trail", async () => {
    const lot = {
      ...existingLot(),
      stockMovements: [{ createdAt: initialMovementAt, refType: "RECEIVING" }],
      _count: { receivings: 2, shipmentItems: 0 }
    };
    const tx = {
      receiving: {
        findUnique: vi.fn().mockResolvedValue({
          id: "receiving-1",
          reagentLotId: "lot-1",
          warehouse: "FINISHED_GOODS",
          quantity: 4,
          createdAt: receiptCreatedAt,
          status: "ACTIVE",
          reagentLot: lot
        }),
        update: vi.fn().mockResolvedValue({}),
        aggregate: vi.fn().mockResolvedValue({
          _min: { receivedDate: lot.receivedDate },
          _sum: { quantity: 6 }
        })
      },
      warehouseStock: { updateMany: vi.fn().mockResolvedValue({ count: 1 }) },
      reagentLot: { update: vi.fn().mockResolvedValue({}) },
      stockMovement: { create: vi.fn().mockResolvedValue({}) },
      auditLog: { create: vi.fn().mockResolvedValue({}) }
    };

    await voidReceivingRecord(transactionDatabase(tx), {
      actorId: "admin-1",
      receivingId: "receiving-1",
      reason: "수량 오등록"
    });

    expect(tx.receiving.update).toHaveBeenCalledWith({
      where: { id: "receiving-1" },
      data: expect.objectContaining({
        status: "CANCELLED",
        cancelledBy: "admin-1",
        cancellationReason: "수량 오등록"
      })
    });
    expect(tx.stockMovement.create).toHaveBeenCalledWith({ data: expect.objectContaining({
      type: "ADJUST",
      quantity: -4,
      refType: "RECEIVING_VOID"
    }) });
    expect(tx.auditLog.create).toHaveBeenCalledWith({ data: expect.objectContaining({ action: "RECEIVING_VOID" }) });
  });
});
