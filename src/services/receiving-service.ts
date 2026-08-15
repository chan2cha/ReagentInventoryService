import type { Prisma, PrismaClient, ReceivingOrigin } from "@prisma/client";
import { receivingHistoryFlags } from "../domain/receiving";
import { RetryableTransactionError, runSerializableTransaction } from "../lib/transaction";

type RegisterReceivingInput = {
  actorId: string;
  allergenId: string;
  expirationDate: Date;
  lotNo: string;
  memo?: string | null;
  origin: ReceivingOrigin;
  quantity: number;
  receivedDate: Date;
  warehouse: string;
};

type UpdateReceivingInput = Omit<RegisterReceivingInput, "actorId" | "origin"> & {
  actorId: string;
  receivingId: string;
};

type VoidReceivingInput = {
  actorId: string;
  reason: string;
  receivingId: string;
};

function assertPositiveQuantity(quantity: number) {
  if (!Number.isSafeInteger(quantity) || quantity < 1) {
    throw new Error("RECEIVING_QUANTITY_INVALID");
  }
}

function assertReceivingDates(receivedDate: Date, expirationDate: Date) {
  if (
    Number.isNaN(receivedDate.getTime())
    || Number.isNaN(expirationDate.getTime())
    || expirationDate <= receivedDate
  ) {
    throw new Error("RECEIVING_DATES_INVALID");
  }
}

function receivingMovementReason(origin: ReceivingOrigin, memo?: string | null) {
  const normalizedMemo = memo?.trim();
  if (normalizedMemo) return normalizedMemo;
  if (origin === "IMPORT") return "엑셀 일괄 입고 등록";
  if (origin === "LEGACY") return "기존 입고";
  return "입고 등록";
}

function receivingCorrectionReason(memo: string | null | undefined, fallback: string) {
  return memo?.trim() || fallback;
}

function activeReceiptAggregate(tx: Prisma.TransactionClient, reagentLotId: string) {
  return tx.receiving.aggregate({
    where: { reagentLotId, status: "ACTIVE" },
    _min: { receivedDate: true },
    _sum: { quantity: true }
  });
}

async function refreshLotAggregate(tx: Prisma.TransactionClient, reagentLotId: string) {
  const aggregate = await activeReceiptAggregate(tx, reagentLotId);
  const initialQuantity = aggregate._sum.quantity ?? 0;

  await tx.reagentLot.update({
    where: { id: reagentLotId },
    data: {
      initialQuantity,
      isActive: initialQuantity > 0,
      ...(aggregate._min.receivedDate ? { receivedDate: aggregate._min.receivedDate } : {})
    }
  });
}

async function mutableReceiving(tx: Prisma.TransactionClient, receivingId: string) {
  const receiving = await tx.receiving.findUnique({
    where: { id: receivingId },
    include: {
      reagentLot: {
        include: {
          stockMovements: { select: { createdAt: true, refType: true } },
          _count: { select: { receivings: true, shipmentItems: true } }
        }
      }
    }
  });

  if (!receiving) throw new Error("RECEIVING_NOT_FOUND");
  if (receiving.status !== "ACTIVE") throw new Error("RECEIVING_CANCELLED");

  const history = receivingHistoryFlags(receiving.createdAt, receiving.reagentLot.stockMovements);
  const hasAnyOperationalHistory = receiving.reagentLot._count.shipmentItems > 0
    || history.hasAnyOperationalHistory;

  return { receiving, hasAnyOperationalHistory, hasSubsequentOperationalHistory: history.hasSubsequentOperationalHistory };
}

export async function registerReceiving(
  tx: Prisma.TransactionClient,
  input: RegisterReceivingInput
) {
  assertPositiveQuantity(input.quantity);
  assertReceivingDates(input.receivedDate, input.expirationDate);

  let lot = await tx.reagentLot.upsert({
    where: {
      allergenId_lotNo_expirationDate: {
        allergenId: input.allergenId,
        lotNo: input.lotNo,
        expirationDate: input.expirationDate
      }
    },
    create: {
      allergenId: input.allergenId,
      lotNo: input.lotNo,
      receivedDate: input.receivedDate,
      expirationDate: input.expirationDate,
      initialQuantity: input.quantity,
      memo: input.memo || null,
      isActive: true
    },
    update: {
      initialQuantity: { increment: input.quantity },
      isActive: true
    }
  });

  if (input.receivedDate < lot.receivedDate) {
    lot = await tx.reagentLot.update({
      where: { id: lot.id },
      data: { receivedDate: input.receivedDate }
    });
  }

  const receiving = await tx.receiving.create({
    data: {
      reagentLotId: lot.id,
      warehouse: input.warehouse,
      quantity: input.quantity,
      receivedDate: input.receivedDate,
      memo: input.memo || null,
      origin: input.origin,
      createdBy: input.actorId
    }
  });

  await tx.warehouseStock.upsert({
    where: {
      reagentLotId_warehouse: {
        reagentLotId: lot.id,
        warehouse: input.warehouse
      }
    },
    create: {
      reagentLotId: lot.id,
      warehouse: input.warehouse,
      quantity: input.quantity
    },
    update: { quantity: { increment: input.quantity } }
  });

  await tx.stockMovement.create({
    data: {
      reagentLotId: lot.id,
      type: "IN",
      quantity: input.quantity,
      warehouse: input.warehouse,
      destinationWarehouse: null,
      reason: receivingMovementReason(input.origin, input.memo),
      refType: input.origin === "IMPORT" ? "RECEIVING_IMPORT" : "RECEIVING",
      refId: receiving.id,
      createdBy: input.actorId
    }
  });

  return receiving;
}

export function updateReceivingRecord(db: PrismaClient, input: UpdateReceivingInput) {
  assertPositiveQuantity(input.quantity);
  assertReceivingDates(input.receivedDate, input.expirationDate);

  return runSerializableTransaction(db, async (tx) => {
    const { receiving, hasAnyOperationalHistory, hasSubsequentOperationalHistory } = await mutableReceiving(tx, input.receivingId);
    const lot = receiving.reagentLot;
    const identityChanged = lot.allergenId !== input.allergenId
      || lot.lotNo !== input.lotNo
      || lot.expirationDate.getTime() !== input.expirationDate.getTime();
    const inventoryChanged = receiving.quantity !== input.quantity
      || receiving.warehouse !== input.warehouse;

    if (identityChanged && hasSubsequentOperationalHistory) {
      throw new Error("RECEIVING_IDENTITY_LOCKED");
    }
    if (inventoryChanged && hasSubsequentOperationalHistory) {
      throw new Error("RECEIVING_INVENTORY_LOCKED");
    }

    let targetLot: { id: string } = lot;
    let relocateReceiving = false;

    if (identityChanged) {
      const matchingLot = await tx.reagentLot.findUnique({
        where: {
          allergenId_lotNo_expirationDate: {
            allergenId: input.allergenId,
            lotNo: input.lotNo,
            expirationDate: input.expirationDate
          }
        },
      });

      if (matchingLot && matchingLot.id !== lot.id) {
        targetLot = matchingLot;
        relocateReceiving = true;
      } else if (lot._count.receivings === 1 && !hasAnyOperationalHistory) {
        targetLot = await tx.reagentLot.update({
          where: { id: lot.id },
          data: {
            allergenId: input.allergenId,
            lotNo: input.lotNo,
            expirationDate: input.expirationDate
          }
        });
      } else {
        targetLot = await tx.reagentLot.create({
          data: {
            allergenId: input.allergenId,
            lotNo: input.lotNo,
            expirationDate: input.expirationDate,
            receivedDate: input.receivedDate,
            initialQuantity: 0,
            memo: input.memo || null,
            isActive: false
          }
        });
        relocateReceiving = true;
      }
    }

    if (relocateReceiving) {
      const removed = await tx.warehouseStock.updateMany({
        where: {
          reagentLotId: lot.id,
          warehouse: receiving.warehouse,
          quantity: { gte: receiving.quantity }
        },
        data: { quantity: { decrement: receiving.quantity } }
      });
      if (removed.count !== 1) throw new RetryableTransactionError();

      await tx.warehouseStock.upsert({
        where: {
          reagentLotId_warehouse: {
            reagentLotId: targetLot.id,
            warehouse: input.warehouse
          }
        },
        create: {
          reagentLotId: targetLot.id,
          warehouse: input.warehouse,
          quantity: input.quantity
        },
        update: { quantity: { increment: input.quantity } }
      });
      await tx.stockMovement.updateMany({
        where: {
          refId: receiving.id,
          refType: { startsWith: "RECEIVING" }
        },
        data: { reagentLotId: targetLot.id }
      });

      if (receiving.warehouse !== input.warehouse) {
        await tx.stockMovement.create({ data: {
          reagentLotId: targetLot.id,
          type: "TRANSFER",
          quantity: receiving.quantity,
          warehouse: receiving.warehouse,
          destinationWarehouse: input.warehouse,
          reason: receivingCorrectionReason(input.memo, "입고창고 오입력 정정"),
          refType: "RECEIVING_CORRECTION",
          refId: receiving.id,
          createdBy: input.actorId
        } });
      }

      const delta = input.quantity - receiving.quantity;
      if (delta !== 0) {
        await tx.stockMovement.create({ data: {
          reagentLotId: targetLot.id,
          type: "ADJUST",
          quantity: delta,
          warehouse: input.warehouse,
          reason: receivingCorrectionReason(input.memo, "입고수량 오입력 정정"),
          refType: "RECEIVING_CORRECTION",
          refId: receiving.id,
          createdBy: input.actorId
        } });
      }
    } else if (inventoryChanged) {
      if (receiving.warehouse === input.warehouse) {
        const delta = input.quantity - receiving.quantity;
        const changed = delta > 0
          ? await tx.warehouseStock.updateMany({
              where: { reagentLotId: lot.id, warehouse: receiving.warehouse },
              data: { quantity: { increment: delta } }
            })
          : await tx.warehouseStock.updateMany({
              where: {
                reagentLotId: lot.id,
                warehouse: receiving.warehouse,
                quantity: { gte: Math.abs(delta) }
              },
              data: { quantity: { decrement: Math.abs(delta) } }
            });
        if (changed.count !== 1) throw new RetryableTransactionError();

        if (delta !== 0) {
          await tx.stockMovement.create({ data: {
            reagentLotId: lot.id,
            type: "ADJUST",
            quantity: delta,
            warehouse: receiving.warehouse,
            reason: receivingCorrectionReason(input.memo, "입고수량 오입력 정정"),
            refType: "RECEIVING_CORRECTION",
            refId: receiving.id,
            createdBy: input.actorId
          } });
        }
      } else {
        const removed = await tx.warehouseStock.updateMany({
          where: {
            reagentLotId: lot.id,
            warehouse: receiving.warehouse,
            quantity: { gte: receiving.quantity }
          },
          data: { quantity: { decrement: receiving.quantity } }
        });
        if (removed.count !== 1) throw new RetryableTransactionError();

        await tx.warehouseStock.upsert({
          where: { reagentLotId_warehouse: { reagentLotId: lot.id, warehouse: input.warehouse } },
          create: { reagentLotId: lot.id, warehouse: input.warehouse, quantity: input.quantity },
          update: { quantity: { increment: input.quantity } }
        });
        await tx.stockMovement.create({ data: {
          reagentLotId: lot.id,
          type: "TRANSFER",
          quantity: receiving.quantity,
          warehouse: receiving.warehouse,
          destinationWarehouse: input.warehouse,
          reason: receivingCorrectionReason(input.memo, "입고창고 오입력 정정"),
          refType: "RECEIVING_CORRECTION",
          refId: receiving.id,
          createdBy: input.actorId
        } });

        const delta = input.quantity - receiving.quantity;
        if (delta !== 0) {
          await tx.stockMovement.create({ data: {
            reagentLotId: lot.id,
            type: "ADJUST",
            quantity: delta,
            warehouse: input.warehouse,
            reason: receivingCorrectionReason(input.memo, "입고수량 오입력 정정"),
            refType: "RECEIVING_CORRECTION",
            refId: receiving.id,
            createdBy: input.actorId
          } });
        }
      }
    }

    await tx.receiving.update({
      where: { id: receiving.id },
      data: {
        reagentLotId: targetLot.id,
        warehouse: input.warehouse,
        quantity: input.quantity,
        receivedDate: input.receivedDate,
        memo: input.memo || null
      }
    });
    await tx.stockMovement.updateMany({
      where: {
        type: "IN",
        refId: receiving.id,
        refType: { in: ["RECEIVING", "RECEIVING_IMPORT"] }
      },
      data: { reason: receivingMovementReason(receiving.origin, input.memo) }
    });
    await tx.stockMovement.updateMany({
      where: {
        type: "TRANSFER",
        refId: receiving.id,
        refType: "RECEIVING_CORRECTION"
      },
      data: { reason: receivingCorrectionReason(input.memo, "입고창고 오입력 정정") }
    });
    await tx.stockMovement.updateMany({
      where: {
        type: "ADJUST",
        refId: receiving.id,
        refType: "RECEIVING_CORRECTION"
      },
      data: { reason: receivingCorrectionReason(input.memo, "입고수량 오입력 정정") }
    });
    if (relocateReceiving) {
      await refreshLotAggregate(tx, lot.id);
      await refreshLotAggregate(tx, targetLot.id);
    } else {
      await refreshLotAggregate(tx, lot.id);
    }

    await tx.auditLog.create({ data: {
      action: "RECEIVING_UPDATE",
      entityType: "RECEIVING",
      entityId: receiving.id,
      description: `${lot.lotNo}→${input.lotNo} 입고 건 정정 (수량 ${receiving.quantity}→${input.quantity}, 창고 ${receiving.warehouse}→${input.warehouse})`,
      actorId: input.actorId
    } });

    return { id: receiving.id };
  });
}

export function voidReceivingRecord(db: PrismaClient, input: VoidReceivingInput) {
  if (!input.reason.trim()) throw new Error("RECEIVING_VOID_REASON_REQUIRED");

  return runSerializableTransaction(db, async (tx) => {
    const { receiving, hasSubsequentOperationalHistory } = await mutableReceiving(tx, input.receivingId);
    if (hasSubsequentOperationalHistory) throw new Error("RECEIVING_VOID_LOCKED");

    const changed = await tx.warehouseStock.updateMany({
      where: {
        reagentLotId: receiving.reagentLotId,
        warehouse: receiving.warehouse,
        quantity: { gte: receiving.quantity }
      },
      data: { quantity: { decrement: receiving.quantity } }
    });
    if (changed.count !== 1) throw new RetryableTransactionError();

    await tx.receiving.update({
      where: { id: receiving.id },
      data: {
        status: "CANCELLED",
        cancelledAt: new Date(),
        cancelledBy: input.actorId,
        cancellationReason: input.reason.trim()
      }
    });
    await tx.stockMovement.create({ data: {
      reagentLotId: receiving.reagentLotId,
      type: "ADJUST",
      quantity: -receiving.quantity,
      warehouse: receiving.warehouse,
      reason: `입고 등록 취소: ${input.reason.trim()}`,
      refType: "RECEIVING_VOID",
      refId: receiving.id,
      createdBy: input.actorId
    } });
    await refreshLotAggregate(tx, receiving.reagentLotId);
    await tx.auditLog.create({ data: {
      action: "RECEIVING_VOID",
      entityType: "RECEIVING",
      entityId: receiving.id,
      description: `${receiving.reagentLot.lotNo} 입고 ${receiving.quantity}개 취소: ${input.reason.trim()}`,
      actorId: input.actorId
    } });

    return { id: receiving.id };
  });
}
