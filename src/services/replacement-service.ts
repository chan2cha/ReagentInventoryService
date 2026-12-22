import { Prisma, type PrismaClient, type ReturnDisposition } from "@prisma/client";
import { cache } from "react";
import { addDateOnlyDays, dateOnlyUtc, inclusiveDateRange, koreaDateKey, koreaDatePrefix } from "../lib/date";
import { RetryableTransactionError, runSerializableTransaction } from "../lib/transaction";
import { shipmentAllocationKey, shipmentItemsSnapshot, type ShipmentCorrectionInput } from "../domain/shipment-correction";

export const REPLACEMENT_POLICY_ID = "default";

export function replacementCandidateWhere(db: Pick<PrismaClient, "shipmentItem">, threshold: Date): Prisma.ShipmentItemWhereInput {
  return {
    shipment: { status: "SHIPPED", purpose: "ORDER" },
    reagentLot: { expirationDate: { lte: threshold } },
    expiryReviewedQuantity: { lt: db.shipmentItem.fields.quantity },
    replacements: { none: { status: "EXCLUDED", origin: "EXPIRY", legacyFullExclusion: true } }
  };
}

export function remainingExpiryQuantity(item: {
  quantity: number;
  expiryReviewedQuantity: number;
  replacements: readonly { status: string; origin: string; legacyFullExclusion: boolean }[];
}) {
  if (item.replacements.some((row) => row.status === "EXCLUDED" && row.origin === "EXPIRY" && row.legacyFullExclusion)) return 0;
  return Math.max(0, item.quantity - item.expiryReviewedQuantity);
}

export const getReplacementPolicy = cache(async (db: Pick<PrismaClient, "replacementPolicy">) => {
  return db.replacementPolicy.findUniqueOrThrow({ where: { id: REPLACEMENT_POLICY_ID } });
});

async function nextReplacementNo(tx: Prisma.TransactionClient, now: Date) {
  const prefix = `REP-${koreaDatePrefix(now)}-`;
  const latest = await tx.replacement.findFirst({
    where: { replacementNo: { startsWith: prefix } },
    orderBy: { replacementNo: "desc" },
    select: { replacementNo: true }
  });
  const sequence = latest ? Number(latest.replacementNo.slice(prefix.length)) + 1 : 1;
  if (!Number.isSafeInteger(sequence) || sequence > 999) throw new Error("REPLACEMENT_DAILY_LIMIT");
  return `${prefix}${String(sequence).padStart(3, "0")}`;
}

export async function confirmReplacement(db: PrismaClient, input: {
  shipmentItemId: string;
  quantity: number;
  actorId: string;
  excludeReason?: string;
  origin?: "EXPIRY" | "PRODUCT_DEFECT";
  reason?: string;
  now?: Date;
}) {
  if (!Number.isSafeInteger(input.quantity) || input.quantity < 1) throw new Error("REPLACEMENT_QUANTITY_INVALID");
  const origin = input.origin ?? "EXPIRY";
  const reason = input.reason?.trim() ?? "";
  if (input.excludeReason && input.excludeReason.trim().length > 500) throw new Error("REPLACEMENT_REASON_INVALID");
  if (origin === "PRODUCT_DEFECT" && !reason) throw new Error("REPLACEMENT_REASON_REQUIRED");
  if (reason.length > 500) throw new Error("REPLACEMENT_REASON_INVALID");
  return runSerializableTransaction(db, async (tx) => {
    const item = await tx.shipmentItem.findUnique({
      where: { id: input.shipmentItemId },
      include: { shipment: true, replacements: true, reagentLot: true }
    });
    if (!item || item.shipment.status !== "SHIPPED" || item.shipment.purpose !== "ORDER") throw new Error("ORIGINAL_SHIPMENT_ITEM_NOT_FOUND");
    const now = input.now ?? new Date();
    const excluded = Boolean(input.excludeReason?.trim());
    if (origin === "EXPIRY") {
      const policy = await tx.replacementPolicy.findUniqueOrThrow({ where: { id: REPLACEMENT_POLICY_ID } });
      if (item.reagentLot.expirationDate > addDateOnlyDays(koreaDateKey(now), policy.detectionDays)) throw new Error("REPLACEMENT_NOT_DUE");
    }
    const remaining = origin === "EXPIRY" ? remainingExpiryQuantity(item) : item.quantity - item.replacementReservedQuantity;
    if (input.quantity > remaining) throw new Error("REPLACEMENT_QUANTITY_EXCEEDS_SHIPMENT");
    await tx.shipmentItem.update({ where: { id: item.id }, data: {
      expiryReviewedQuantity: { increment: input.quantity },
      ...(!excluded ? { replacementReservedQuantity: { increment: input.quantity } } : {})
    } });
    const replacementNo = await nextReplacementNo(tx, now);
    let replacement;
    try { replacement = await tx.replacement.create({ data: {
      replacementNo,
      originalShipmentItemId: item.id,
      confirmedQuantity: input.quantity,
      origin,
      reason: reason || null,
      status: excluded ? "EXCLUDED" : "CONFIRMED",
      exclusionReason: excluded ? input.excludeReason!.trim() : null,
      createdBy: input.actorId
    }}); } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") throw new RetryableTransactionError();
      throw error;
    }
    await tx.auditLog.create({ data: {
      action: excluded ? "REPLACEMENT_EXCLUDE" : "REPLACEMENT_CONFIRM",
      entityType: "REPLACEMENT", entityId: replacement.id,
      description: excluded
        ? `${replacementNo} 교환 ${input.quantity}개 제외: ${input.excludeReason!.trim()}`
        : origin === "PRODUCT_DEFECT"
          ? `${replacementNo} 제품 하자 교환 ${input.quantity}개 등록: ${reason}`
          : `${replacementNo} 교환 ${input.quantity}개 확정${reason ? `: ${reason}` : ""}`,
      actorId: input.actorId
    }});
    return replacement;
  });
}

export async function registerDefectReplacement(db: PrismaClient, input: {
  shipmentItemId: string;
  quantity: number;
  reason: string;
  actorId: string;
  now?: Date;
}) {
  return confirmReplacement(db, {
    shipmentItemId: input.shipmentItemId,
    quantity: input.quantity,
    reason: input.reason,
    actorId: input.actorId,
    origin: "PRODUCT_DEFECT",
    now: input.now
  });
}

export async function updateDefectReplacement(db: PrismaClient, input: {
  replacementId: string;
  shipmentItemId: string;
  quantity: number;
  reason: string;
  actorId: string;
  allowDefect?: boolean;
}) {
  if (!input.replacementId.trim()) throw new Error("REPLACEMENT_NOT_FOUND");
  if (!Number.isSafeInteger(input.quantity) || input.quantity < 1) throw new Error("REPLACEMENT_QUANTITY_INVALID");
  const reason = input.reason.trim();
  if (reason.length > 500) throw new Error("REPLACEMENT_REASON_INVALID");

  return runSerializableTransaction(db, async (tx) => {
    const replacement = await tx.replacement.findUnique({ where: { id: input.replacementId } });
    if (!replacement) throw new Error("REPLACEMENT_NOT_FOUND");
    if (replacement.origin === "PRODUCT_DEFECT" && input.allowDefect === false) throw new Error("FORBIDDEN");
    if (replacement.origin === "PRODUCT_DEFECT" && !reason) throw new Error("REPLACEMENT_REASON_REQUIRED");
    if (replacement.status !== "CONFIRMED" || replacement.replacementShipmentId) {
      throw new Error("REPLACEMENT_NOT_EDITABLE");
    }

    const item = await tx.shipmentItem.findUnique({
      where: { id: input.shipmentItemId },
      include: { shipment: true, replacements: true }
    });
    if (!item || item.shipment.status !== "SHIPPED" || item.shipment.purpose !== "ORDER") {
      throw new Error("ORIGINAL_SHIPMENT_ITEM_NOT_FOUND");
    }
    const sameItem = item.id === replacement.originalShipmentItemId;
    if (replacement.origin === "EXPIRY" && !sameItem) throw new Error("REPLACEMENT_ORIGIN_NOT_EDITABLE");
    const remaining = (replacement.origin === "EXPIRY" ? remainingExpiryQuantity(item) : item.quantity - item.replacementReservedQuantity) + (sameItem ? replacement.confirmedQuantity : 0);
    if (input.quantity > remaining) throw new Error("REPLACEMENT_QUANTITY_EXCEEDS_SHIPMENT");
    await tx.shipmentItem.update({ where: { id: replacement.originalShipmentItemId }, data: { replacementReservedQuantity: { decrement: replacement.confirmedQuantity }, expiryReviewedQuantity: { decrement: replacement.confirmedQuantity } } });
    await tx.shipmentItem.update({ where: { id: item.id }, data: { replacementReservedQuantity: { increment: input.quantity }, expiryReviewedQuantity: { increment: input.quantity } } });

    const updated = await tx.replacement.update({
      where: { id: replacement.id },
      data: {
        originalShipmentItemId: item.id,
        confirmedQuantity: input.quantity,
        reason: reason || null
      }
    });
    await tx.auditLog.create({ data: {
      action: "REPLACEMENT_UPDATE",
      entityType: "REPLACEMENT",
      entityId: replacement.id,
      description: `${replacement.replacementNo} 교환 수정: ${input.quantity}개, ${reason}`,
      actorId: input.actorId
    }});
    return updated;
  });
}

export async function deleteDefectReplacement(db: PrismaClient, input: {
  replacementId: string;
  reason: string;
  actorId: string;
}) {
  if (!input.replacementId.trim()) throw new Error("REPLACEMENT_NOT_FOUND");
  const reason = input.reason.trim();
  if (!reason) throw new Error("REPLACEMENT_DELETE_REASON_REQUIRED");
  if (reason.length > 200) throw new Error("REPLACEMENT_DELETE_REASON_INVALID");

  return runSerializableTransaction(db, async (tx) => {
    const replacement = await tx.replacement.findUnique({ where: { id: input.replacementId } });
    if (!replacement) throw new Error("REPLACEMENT_NOT_FOUND");
    if (replacement.origin !== "PRODUCT_DEFECT") throw new Error("REPLACEMENT_ORIGIN_NOT_EDITABLE");
    if (replacement.status !== "CONFIRMED" || replacement.replacementShipmentId) {
      throw new Error("REPLACEMENT_NOT_EDITABLE");
    }

    await tx.shipmentItem.update({ where: { id: replacement.originalShipmentItemId }, data: { replacementReservedQuantity: { decrement: replacement.confirmedQuantity }, expiryReviewedQuantity: { decrement: replacement.confirmedQuantity } } });
    await tx.replacement.update({ where: { id: replacement.id }, data: { status: "CANCELLED", cancellationReason: reason, cancelledAt: new Date() } });
    await tx.auditLog.create({ data: {
      action: "REPLACEMENT_CANCEL",
      entityType: "REPLACEMENT",
      entityId: replacement.id,
      description: `${replacement.replacementNo} 제품 하자 교환 취소: ${reason}`,
      actorId: input.actorId
    }});
    return replacement;
  });
}

export async function completeReplacement(db: PrismaClient, input: {
  replacementId: string;
  disposition?: ReturnDisposition;
  actorId: string;
  now?: Date;
  shipmentDate?: string;
  memo?: string;
  returnDate?: string;
  returnNote?: string;
  allocations?: Array<{ lotId: string; warehouse: string; quantity: number }>;
}) {
  return runSerializableTransaction(db, async (tx) => {
    const replacement = await tx.replacement.findUnique({
      where: { id: input.replacementId },
      include: { originalShipmentItem: { include: { shipment: { include: { order: true } }, reagentLot: { include: { allergen: true } } } } }
    });
    if (!replacement) throw new Error("REPLACEMENT_NOT_FOUND");
    if (replacement.status !== "CONFIRMED") throw new Error("REPLACEMENT_NOT_CONFIRMED");
    if (replacement.originalShipmentItem.shipment.status !== "SHIPPED" || replacement.originalShipmentItem.shipment.purpose !== "ORDER") throw new Error("ORIGINAL_SHIPMENT_ITEM_NOT_FOUND");
    const now = input.now ?? new Date();
    const todayKey = koreaDateKey(now);
    const dateKey = input.shipmentDate ?? todayKey;
    const shipmentDate = inclusiveDateRange({ from: dateKey })?.gte;
    if (!shipmentDate || shipmentDate > dateOnlyUtc(todayKey) || shipmentDate < replacement.originalShipmentItem.shipment.shipmentDate) throw new Error("REPLACEMENT_DATE_INVALID");
    const tomorrow = addDateOnlyDays(dateKey, 1);
    const memo = input.memo?.trim();
    const returnDate = input.returnDate ? inclusiveDateRange({ from: input.returnDate })?.gte : dateOnlyUtc(todayKey);
    if (returnDate && (returnDate > dateOnlyUtc(todayKey) || returnDate < replacement.originalShipmentItem.shipment.shipmentDate)) throw new Error("REPLACEMENT_DATE_INVALID");
    if ((memo && memo.length > 500) || (input.returnNote && input.returnNote.length > 500)) throw new Error("REPLACEMENT_REASON_INVALID");
    const isDefectReplacement = replacement.origin === "PRODUCT_DEFECT";
    const policy = isDefectReplacement
      ? null
      : await tx.replacementPolicy.findUniqueOrThrow({ where: { id: REPLACEMENT_POLICY_ID } });
    const eligibleLotWhere: Prisma.ReagentLotWhereInput = {
      allergenId: replacement.originalShipmentItem.allergenId,
      isActive: true,
      receivedDate: { lt: tomorrow },
      expirationDate: { gte: addDateOnlyDays(dateKey, policy?.minimumDeliveryShelfDays ?? 0) }
    };
    const stocks = await tx.warehouseStock.findMany({
      where: {
        ...(input.allocations ? {} : { warehouse: "FINISHED_GOODS" }),
        quantity: { gt: 0 },
        reagentLot: { is: eligibleLotWhere }
      },
      include: { reagentLot: true },
      orderBy: [
        { reagentLot: { expirationDate: "asc" } },
        { reagentLot: { lotNo: "asc" } }
      ]
    });
    const activeWarehouses = new Set((await tx.warehouse.findMany({ where: { isActive: true }, select: { code: true } })).map((warehouse) => warehouse.code));
    let remaining = replacement.confirmedQuantity;
    const allocations: Array<{ id: string; warehouse: string; quantity: number }> = [];
    if (input.allocations) {
      const seen = new Set<string>();
      for (const allocation of input.allocations) {
        const key = `${allocation.lotId}:${allocation.warehouse}`;
        const stock = stocks.find((row) => row.reagentLotId === allocation.lotId && row.warehouse === allocation.warehouse);
        if (seen.has(key) || !Number.isSafeInteger(allocation.quantity) || allocation.quantity < 1 || !stock || !activeWarehouses.has(allocation.warehouse) || stock.quantity < allocation.quantity) throw new Error("REPLACEMENT_ALLOCATION_INVALID");
        seen.add(key);
        allocations.push({ id: allocation.lotId, warehouse: allocation.warehouse, quantity: allocation.quantity });
        remaining -= allocation.quantity;
      }
      if (remaining !== 0) throw new Error("REPLACEMENT_ALLOCATION_QUANTITY");
    } else for (const stock of stocks) {
      if (remaining === 0) break;
      if (!activeWarehouses.has(stock.warehouse)) continue;
      const quantity = Math.min(remaining, stock.quantity);
      allocations.push({ id: stock.reagentLotId, warehouse: stock.warehouse, quantity });
      remaining -= quantity;
    }
    if (remaining > 0) {
      throw new Error(isDefectReplacement
        ? "DEFECT_REPLACEMENT_STOCK_INSUFFICIENT"
        : "REPLACEMENT_STOCK_INSUFFICIENT");
    }
    for (const allocation of allocations) {
      const changed = await tx.warehouseStock.updateMany({ where: {
        reagentLotId: allocation.id,
        warehouse: allocation.warehouse,
        quantity: { gte: allocation.quantity },
        reagentLot: { is: eligibleLotWhere }
      }, data: { quantity: { decrement: allocation.quantity } } });
      if (changed.count !== 1) throw new RetryableTransactionError();
    }
    const shipment = await tx.shipment.create({ data: {
      orderId: replacement.originalShipmentItem.shipment.orderId,
      purpose: "REPLACEMENT", status: "SHIPPED", shippedBy: input.actorId,
      shippedAt: now,
      shipmentDate,
      memo: memo || null
    }});
    await tx.shipmentItem.createMany({
      data: allocations.map((allocation) => ({
        shipmentId: shipment.id,
        reagentLotId: allocation.id,
        allergenId: replacement.originalShipmentItem.allergenId,
        warehouse: allocation.warehouse,
        quantity: allocation.quantity
      }))
    });
    await tx.stockMovement.createMany({
      data: allocations.map((allocation) => ({
        reagentLotId: allocation.id,
        type: "OUT" as const,
        quantity: allocation.quantity,
        warehouse: allocation.warehouse,
        reason: `${replacement.replacementNo} 교환`,
        refType: "REPLACEMENT",
        refId: replacement.id,
        createdBy: input.actorId
      }))
    });
    const completed = await tx.replacement.update({ where: { id: replacement.id }, data: {
      status: "COMPLETED", returnDisposition: input.disposition ?? "NOT_COLLECTED",
      ...(input.disposition && input.disposition !== "NOT_COLLECTED" ? { returnProcessedAt: returnDate } : {}),
      returnNote: input.returnNote?.trim() || null,
      replacementShipmentId: shipment.id, completedBy: input.actorId, completedAt: now
    }});
    await tx.auditLog.create({ data: { action: "REPLACEMENT_COMPLETE", entityType: "REPLACEMENT", entityId: replacement.id, description: `${replacement.replacementNo} 교환품 ${replacement.confirmedQuantity}개 출고 완료 · 실제 출고일 ${dateKey} · 기존품 ${input.disposition ?? "NOT_COLLECTED"}${input.returnNote ? ` · ${input.returnNote}` : ""}`, actorId: input.actorId } });
    return completed;
  });
}

export async function cancelReplacement(db: PrismaClient, input: { replacementId: string; actorId: string; reason: string; allowPendingDefect?: boolean }) {
  const reason = input.reason.trim();
  if (!reason || reason.length > 500) throw new Error("REPLACEMENT_REASON_REQUIRED");
  return runSerializableTransaction(db, async (tx) => {
    const row = await tx.replacement.findUnique({ where: { id: input.replacementId }, include: { replacementShipment: { include: { items: true } } } });
    if (!row || row.status === "CANCELLED") throw new Error("REPLACEMENT_NOT_EDITABLE");
    if (row.origin === "PRODUCT_DEFECT" && row.status === "CONFIRMED" && input.allowPendingDefect === false) throw new Error("FORBIDDEN");
    if (row.status === "COMPLETED") {
      if (!row.replacementShipment || row.replacementShipment.status !== "SHIPPED") throw new Error("REPLACEMENT_NOT_EDITABLE");
      const active = new Set((await tx.warehouse.findMany({ where: { isActive: true }, select: { code: true } })).map((warehouse) => warehouse.code));
      for (const item of row.replacementShipment.items) {
        if (!active.has(item.warehouse)) throw new Error("REPLACEMENT_RESTORE_WAREHOUSE_INACTIVE");
        await tx.warehouseStock.update({ where: { reagentLotId_warehouse: { reagentLotId: item.reagentLotId, warehouse: item.warehouse } }, data: { quantity: { increment: item.quantity } } });
        await tx.stockMovement.create({ data: { reagentLotId: item.reagentLotId, warehouse: item.warehouse, quantity: item.quantity, type: "REVERSE", refType: "REPLACEMENT", refId: row.id, reason: `${row.replacementNo} 교환 취소: ${reason}`, createdBy: input.actorId } });
      }
      await tx.shipment.update({ where: { id: row.replacementShipment.id }, data: { status: "CANCELLED" } });
    }
    if (row.status === "CONFIRMED" || row.status === "COMPLETED") {
      await tx.shipmentItem.update({ where: { id: row.originalShipmentItemId }, data: { replacementReservedQuantity: { decrement: row.confirmedQuantity }, expiryReviewedQuantity: { decrement: row.confirmedQuantity } } });
    } else if (row.status === "EXCLUDED" && !row.legacyFullExclusion) {
      await tx.shipmentItem.update({ where: { id: row.originalShipmentItemId }, data: { expiryReviewedQuantity: { decrement: row.confirmedQuantity } } });
    }
    await tx.replacement.update({ where: { id: row.id }, data: { status: "CANCELLED", cancellationReason: reason, cancelledAt: new Date() } });
    await tx.auditLog.create({ data: { action: "REPLACEMENT_CANCEL", entityType: "REPLACEMENT", entityId: row.id, actorId: input.actorId, description: `${row.replacementNo} 교환 취소: ${reason}` } });
  });
}

export async function updateCompletedReplacement(db: PrismaClient, input: { replacementId: string; actorId: string; shipmentDate: string; memo: string; disposition: ReturnDisposition; returnDate?: string; returnNote: string; correction?: ShipmentCorrectionInput; now?: Date }) {
  const today = dateOnlyUtc(koreaDateKey(input.now ?? new Date()));
  const shipmentDate = inclusiveDateRange({ from: input.shipmentDate })?.gte;
  const returnDate = input.returnDate ? inclusiveDateRange({ from: input.returnDate })?.gte : null;
  if (!shipmentDate || shipmentDate > today || (returnDate && returnDate > today)) throw new Error("REPLACEMENT_DATE_INVALID");
  if (input.memo.length > 500 || input.returnNote.length > 500) throw new Error("REPLACEMENT_REASON_INVALID");
  return runSerializableTransaction(db, async (tx) => {
    const row = await tx.replacement.findUnique({ where: { id: input.replacementId }, include: { originalShipmentItem: { include: { shipment: true, replacements: { select: { status: true, origin: true, legacyFullExclusion: true } } } }, replacementShipment: { include: { items: { include: { reagentLot: true } } } } } });
    if (!row || row.status !== "COMPLETED" || !row.replacementShipment || row.replacementShipment.status !== "SHIPPED") throw new Error("REPLACEMENT_NOT_EDITABLE");
    if (input.disposition !== "NOT_COLLECTED" && !returnDate && (row.returnDisposition !== input.disposition || row.returnProcessedAt)) throw new Error("REPLACEMENT_RETURN_DATE_REQUIRED");
    if (shipmentDate < row.originalShipmentItem.shipment.shipmentDate || (returnDate && returnDate < row.originalShipmentItem.shipment.shipmentDate)) throw new Error("REPLACEMENT_DATE_INVALID");
    const shipment = row.replacementShipment;
    const before = new Map(shipment.items.map((item) => [shipmentAllocationKey(item.reagentLotId, item.warehouse), item]));
    const next = new Map<string, { lotId: string; warehouse: string; quantity: number }>();
    if (input.correction) {
      if (input.correction.snapshot !== shipmentItemsSnapshot(shipment.items)) throw new Error("SHIPMENT_ITEMS_CHANGED");
      for (const allocation of input.correction.allocations) {
        if (allocation.orderItemId !== row.originalShipmentItemId || !Number.isSafeInteger(allocation.quantity) || allocation.quantity < 1) throw new Error("REPLACEMENT_ALLOCATION_INVALID");
        const key = shipmentAllocationKey(allocation.lotId, allocation.warehouse);
        const quantity = (next.get(key)?.quantity ?? 0) + allocation.quantity;
        next.set(key, { ...allocation, quantity });
      }
    }
    const changed = input.correction && (before.size !== next.size || [...next].some(([key, item]) => before.get(key)?.quantity !== item.quantity));
    if (changed || shipmentDate.getTime() !== shipment.shipmentDate.getTime()) {
      const policy = row.origin === "EXPIRY" ? await tx.replacementPolicy.findUniqueOrThrow({ where: { id: REPLACEMENT_POLICY_ID } }) : null;
      const expiry = addDateOnlyDays(input.shipmentDate, policy?.minimumDeliveryShelfDays ?? 0);
      const received = addDateOnlyDays(input.shipmentDate, 1);
      if (changed) {
        if (row.originalShipmentItem.shipment.status !== "SHIPPED") throw new Error("ORIGINAL_SHIPMENT_ITEM_NOT_FOUND");
        const quantity = [...next.values()].reduce((sum, item) => sum + item.quantity, 0);
        const remaining = row.origin === "EXPIRY" ? remainingExpiryQuantity(row.originalShipmentItem) : row.originalShipmentItem.quantity - row.originalShipmentItem.replacementReservedQuantity;
        const limit = remaining + row.confirmedQuantity;
        if (!quantity || quantity > limit) throw new Error("REPLACEMENT_QUANTITY_EXCEEDS_SHIPMENT");
        const active = new Set((await tx.warehouse.findMany({ where: { isActive: true }, select: { code: true } })).map((warehouse) => warehouse.code));
        for (const allocation of next.values()) {
          const stock = await tx.warehouseStock.findUnique({ where: { reagentLotId_warehouse: { reagentLotId: allocation.lotId, warehouse: allocation.warehouse } }, include: { reagentLot: true } });
          const previous = before.get(shipmentAllocationKey(allocation.lotId, allocation.warehouse))?.quantity ?? 0;
          if (!stock || stock.reagentLot.allergenId !== row.originalShipmentItem.allergenId || stock.reagentLot.expirationDate < expiry || stock.reagentLot.receivedDate >= received || (allocation.quantity > previous && (!active.has(allocation.warehouse) || !stock.reagentLot.isActive || stock.quantity < allocation.quantity - previous))) throw new Error("REPLACEMENT_ALLOCATION_INVALID");
        }
        for (const key of [...new Set([...before.keys(), ...next.keys()])].sort()) {
          const old = before.get(key), replacement = next.get(key);
          const oldQuantity = old?.quantity ?? 0, newQuantity = replacement?.quantity ?? 0;
          const delta = newQuantity - oldQuantity;
          if (!delta) continue;
          const lotId = replacement?.lotId ?? old!.reagentLotId;
          const warehouse = replacement?.warehouse ?? old!.warehouse;
          if (delta < 0 && !active.has(warehouse)) throw new Error("REPLACEMENT_RESTORE_WAREHOUSE_INACTIVE");
          const stock = await tx.warehouseStock.updateMany({ where: { reagentLotId: lotId, warehouse, ...(delta > 0 ? { quantity: { gte: delta } } : {}) }, data: { quantity: { increment: -delta } } });
          if (stock.count !== 1) throw new RetryableTransactionError();
          if (old && replacement) await tx.shipmentItem.update({ where: { id: old.id }, data: { quantity: newQuantity } });
          else if (old) await tx.shipmentItem.delete({ where: { id: old.id } });
          else await tx.shipmentItem.create({ data: { shipmentId: shipment.id, reagentLotId: lotId, warehouse, allergenId: row.originalShipmentItem.allergenId, quantity: newQuantity } });
          await tx.stockMovement.create({ data: { reagentLotId: lotId, warehouse, quantity: Math.abs(delta), type: delta > 0 ? "OUT" : "REVERSE", refType: "REPLACEMENT", refId: row.id, reason: `${row.replacementNo} 교환 출고 정정 ${oldQuantity}→${newQuantity}개`, createdBy: input.actorId } });
        }
        await tx.shipmentItem.update({ where: { id: row.originalShipmentItemId }, data: { replacementReservedQuantity: { increment: quantity - row.confirmedQuantity }, expiryReviewedQuantity: { increment: quantity - row.confirmedQuantity } } });
        await tx.replacement.update({ where: { id: row.id }, data: { confirmedQuantity: quantity } });
        await tx.auditLog.create({ data: { action: "REPLACEMENT_UPDATE", entityType: "REPLACEMENT", entityId: row.id, actorId: input.actorId, description: `${row.replacementNo} 교환 출고 품목 정정: ${row.confirmedQuantity}→${quantity}개` } });
      } else if (shipment.items.some((item) => item.reagentLot.expirationDate < expiry || item.reagentLot.receivedDate >= received)) throw new Error("REPLACEMENT_ALLOCATION_INVALID");
    }
    await tx.shipment.update({ where: { id: row.replacementShipment.id }, data: { shipmentDate, memo: input.memo.trim() || null } });
    await tx.replacement.update({ where: { id: row.id }, data: { returnDisposition: input.disposition, returnProcessedAt: input.disposition === "NOT_COLLECTED" ? null : returnDate, returnNote: input.returnNote || null } });
    await tx.auditLog.create({ data: { action: "REPLACEMENT_UPDATE", entityType: "REPLACEMENT", entityId: row.id, actorId: input.actorId, description: `${row.replacementNo} 실제 출고일 ${shipment.shipmentDate.toISOString().slice(0, 10)}→${input.shipmentDate} · 회수 상태 ${row.returnDisposition ?? "미기록"}→${input.disposition} · 처리일 ${row.returnProcessedAt?.toISOString().slice(0, 10) ?? "미기록"}→${input.disposition === "NOT_COLLECTED" ? "-" : input.returnDate || "미기록"}${input.returnNote ? ` · ${input.returnNote}` : ""}` } });
  });
}
