import type { Prisma } from "@prisma/client";
import { addDateOnlyDays } from "../lib/date";
import { shipmentAllocationKey, shipmentItemsSnapshot, type ShipmentCorrectionInput } from "../domain/shipment-correction";
import { isOrderNumberConflict, nextOrderNo } from "./order-create-service";
import { RetryableTransactionError } from "../lib/transaction";

type QuantityByAllergen = Map<string, number>;

function totals(items: readonly { allergenId: string; quantity: number }[]): QuantityByAllergen {
  const result: QuantityByAllergen = new Map();
  for (const item of items) result.set(item.allergenId, (result.get(item.allergenId) ?? 0) + item.quantity);
  return result;
}

function shortages(requested: QuantityByAllergen, shipped: QuantityByAllergen) {
  return [...requested].flatMap(([allergenId, quantity]) => {
    const remaining = quantity - (shipped.get(allergenId) ?? 0);
    return remaining > 0 ? [{ allergenId, quantity: remaining }] : [];
  });
}

function sameItems(left: readonly { allergenId: string; quantity: number }[], right: readonly { allergenId: string; quantity: number }[]) {
  const leftTotals = totals(left);
  const rightTotals = totals(right);
  return leftTotals.size === rightTotals.size && [...leftTotals].every(([id, quantity]) => rightTotals.get(id) === quantity);
}

export async function correctShipmentItems(
  tx: Prisma.TransactionClient,
  shipmentId: string,
  actorId: string,
  shipmentDate: Date,
  memo: string | null,
  correction: ShipmentCorrectionInput
) {
  const shipment = await tx.shipment.findUniqueOrThrow({ where: { id: shipmentId }, include: {
    items: { include: { replacements: { select: { id: true } }, reagentLot: { select: { lotNo: true } } } },
    order: { include: { items: true } },
    shortageReorder: { include: { items: true } }
  } });

  if (correction.snapshot !== shipmentItemsSnapshot(shipment.items)) throw new Error("SHIPMENT_ITEMS_CHANGED");
  if (shipment.status !== "SHIPPED" || shipment.purpose !== "ORDER" || shipment.order.status !== "SHIPPED") throw new Error("SHIPMENT_NOT_EDITABLE");

  const originalByKey = new Map<string, { quantity: number; items: typeof shipment.items }>();
  for (const item of shipment.items) {
    const key = shipmentAllocationKey(item.reagentLotId, item.warehouse);
    const original = originalByKey.get(key) ?? { quantity: 0, items: [] };
    original.quantity += item.quantity;
    original.items.push(item);
    originalByKey.set(key, original);
  }

  const orderItems = new Map(shipment.order.items.map((item) => [item.id, item]));
  const correctedByKey = new Map<string, { lotId: string; warehouse: string; allergenId: string; quantity: number }>();
  for (const allocation of correction.allocations) {
    const orderedItem = orderItems.get(allocation.orderItemId);
    if (!orderedItem || !allocation.lotId || !allocation.warehouse || !Number.isSafeInteger(allocation.quantity) || allocation.quantity < 1) {
      throw new Error("INVALID_ALLOCATION");
    }
    const key = shipmentAllocationKey(allocation.lotId, allocation.warehouse);
    const previous = correctedByKey.get(key);
    if (previous && previous.allergenId !== orderedItem.allergenId) throw new Error("INVALID_ALLOCATION");
    correctedByKey.set(key, {
      lotId: allocation.lotId, warehouse: allocation.warehouse, allergenId: orderedItem.allergenId,
      quantity: (previous?.quantity ?? 0) + allocation.quantity
    });
  }

  const corrected = [...correctedByKey.values()];
  if (!corrected.length) throw new Error("NO_ALLOCATIONS");
  const changed = correctedByKey.size !== originalByKey.size || corrected.some((item) => {
    const original = originalByKey.get(shipmentAllocationKey(item.lotId, item.warehouse));
    return !original || original.quantity !== item.quantity || original.items[0].allergenId !== item.allergenId;
  });
  if (!changed) return false;

  // A linked replacement identifies a specific shipped LOT and quantity. Keep that history intact.
  if (shipment.items.some((item) => item.replacements.length)) throw new Error("SHIPMENT_REPLACEMENT_LINKED");
  if (shipment.shortageReorder?.status === "SHIPPED") throw new Error("SHORTAGE_REORDER_ALREADY_SHIPPED");

  const requested = totals(shipment.order.items);
  const shipped = totals(corrected);
  for (const [allergenId, quantity] of shipped) {
    if (quantity > (requested.get(allergenId) ?? 0)) throw new Error("SHIPMENT_QUANTITY_EXCEEDS_ORDER");
  }
  const nextShortages = shortages(requested, shipped);
  const previousShortages = shortages(requested, totals(shipment.items));
  if (shipment.shortageReorder?.shortageAdjusted && !sameItems(nextShortages, previousShortages)) {
    throw new Error("SHORTAGE_ADJUSTED");
  }
  if (nextShortages.length && !memo?.trim()) throw new Error("PARTIAL_SHIPMENT_MEMO_REQUIRED");

  const dayAfter = addDateOnlyDays(shipmentDate.toISOString().slice(0, 10), 1);
  const stockRows = await tx.warehouseStock.findMany({ where: {
    reagentLotId: { in: corrected.map((item) => item.lotId) },
    warehouse: { in: corrected.map((item) => item.warehouse) }
  }, include: { reagentLot: true } });
  const stocks = new Map(stockRows.map((stock) => [shipmentAllocationKey(stock.reagentLotId, stock.warehouse), stock]));
  const warehouses = new Map((await tx.warehouse.findMany({ select: { code: true, isActive: true } })).map((warehouse) => [warehouse.code, warehouse.isActive]));

  for (const item of corrected) {
    const key = shipmentAllocationKey(item.lotId, item.warehouse);
    const stock = stocks.get(key);
    const previousQuantity = originalByKey.get(key)?.quantity ?? 0;
    if (!stock || stock.reagentLot.allergenId !== item.allergenId) throw new Error("INVALID_ALLOCATION");
    if (stock.reagentLot.receivedDate >= dayAfter || stock.reagentLot.expirationDate < shipmentDate) throw new Error(`SHIPMENT_DATE_LOT_INVALID:${stock.reagentLot.lotNo}`);
    if (item.quantity > previousQuantity && (!stock.reagentLot.isActive || !warehouses.get(item.warehouse) || stock.quantity < item.quantity - previousQuantity)) {
      throw new Error("ALLOCATION_UNAVAILABLE");
    }
  }

  const keys = [...new Set([...originalByKey.keys(), ...correctedByKey.keys()])].sort();
  const changes: string[] = [];
  for (const key of keys) {
    const original = originalByKey.get(key);
    const next = correctedByKey.get(key);
    const oldItem = original?.items[0];
    const before = original?.quantity ?? 0;
    const after = next?.quantity ?? 0;
    if (before === after) continue;

    const lotId = next?.lotId ?? oldItem!.reagentLotId;
    const warehouse = next?.warehouse ?? oldItem!.warehouse;
    const delta = after - before;
    if (delta < 0 && !warehouses.get(warehouse)) throw new Error("SHIPMENT_RESTORE_WAREHOUSE_INACTIVE");
    const stockChange = await tx.warehouseStock.updateMany({ where: {
      reagentLotId: lotId, warehouse, ...(delta > 0 ? { quantity: { gte: delta } } : {})
    }, data: { quantity: delta > 0 ? { decrement: delta } : { increment: -delta } } });
    if (stockChange.count !== 1) throw new Error("ALLOCATION_UNAVAILABLE");

    if (original && next) {
      await tx.shipmentItem.update({ where: { id: oldItem!.id }, data: { quantity: after } });
      const duplicateIds = original.items.slice(1).map((item) => item.id);
      if (duplicateIds.length) await tx.shipmentItem.deleteMany({ where: { id: { in: duplicateIds } } });
    } else if (original) {
      await tx.shipmentItem.deleteMany({ where: { id: { in: original.items.map((item) => item.id) } } });
    } else if (next) {
      await tx.shipmentItem.create({ data: {
        shipmentId, reagentLotId: lotId, allergenId: next.allergenId, warehouse, quantity: after
      } });
    }

    const lotNo = oldItem?.reagentLot.lotNo ?? stocks.get(key)?.reagentLot.lotNo ?? lotId;
    changes.push(`${lotNo}(${warehouse}) ${before}→${after}개`);
    await tx.stockMovement.create({ data: {
      reagentLotId: lotId, warehouse, type: delta > 0 ? "OUT" : "REVERSE", quantity: Math.abs(delta),
      reason: `${shipment.order.orderNo} 출고 품목 정정 ${before}→${after}개`,
      refType: "SHIPMENT_CORRECTION", refId: shipmentId, createdBy: actorId
    } });
  }

  const shortageOrder = shipment.shortageReorder;
  if (nextShortages.length && !shortageOrder) {
    let order;
    try {
      order = await tx.order.create({ data: {
        orderNo: await nextOrderNo(tx), clientId: shipment.order.clientId, status: "RECEIVED",
        origin: "SHORTAGE_REORDER", shortageFromShipmentId: shipmentId, createdBy: actorId,
        memo: `${shipment.order.orderNo} 재고 부족분 자동 재주문`, items: { createMany: { data: nextShortages } }
      } });
    } catch (error) {
      if (isOrderNumberConflict(error)) throw new RetryableTransactionError();
      throw error;
    }
    await tx.auditLog.create({ data: { action: "ORDER_CREATE_SHORTAGE_REORDER", entityType: "ORDER", entityId: order.id, actorId, description: `${shipment.order.orderNo} 출고 정정으로 부족분 재주문 생성: ${order.orderNo}` } });
  } else if (nextShortages.length && shortageOrder && !shortageOrder.shortageAdjusted && (
    !sameItems(nextShortages, previousShortages) || (shortageOrder.status !== "CANCELLED" && !sameItems(nextShortages, shortageOrder.items))
  )) {
    await tx.orderItem.deleteMany({ where: { orderId: shortageOrder.id } });
    await tx.orderItem.createMany({ data: nextShortages.map((item) => ({ ...item, orderId: shortageOrder.id })) });
    await tx.order.update({ where: { id: shortageOrder.id }, data: {
      shortageRevision: { increment: 1 }, shortageReason: null,
      status: shortageOrder.status === "CANCELLED" ? "RECEIVED" : shortageOrder.status
    } });
    await tx.auditLog.create({ data: { action: "ORDER_UPDATE_SHORTAGE_REORDER", entityType: "ORDER", entityId: shortageOrder.id, actorId, description: `${shipment.order.orderNo} 출고 정정으로 부족분 재주문 갱신: ${shortageOrder.orderNo}` } });
  } else if (!nextShortages.length && shortageOrder && shortageOrder.status !== "CANCELLED") {
    await tx.order.update({ where: { id: shortageOrder.id }, data: { status: "CANCELLED" } });
    await tx.auditLog.create({ data: { action: "ORDER_CANCEL_SHORTAGE_REORDER", entityType: "ORDER", entityId: shortageOrder.id, actorId, description: `${shipment.order.orderNo} 출고 정정으로 부족분 해소: ${shortageOrder.orderNo}` } });
  }

  await tx.shipment.update({ where: { id: shipmentId }, data: { fulfillmentStatus: nextShortages.length ? "PARTIAL" : "NORMAL" } });
  await tx.auditLog.create({ data: { action: "SHIPMENT_ITEMS_UPDATE", entityType: "SHIPMENT", entityId: shipmentId, actorId, description: `${shipment.order.orderNo} 출고 품목 정정 · ${changes.join(" / ")}` } });
  return true;
}
