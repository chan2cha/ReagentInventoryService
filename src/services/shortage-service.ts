import type { PrismaClient, UserRole } from "@prisma/client";
import { runSerializableTransaction } from "../lib/transaction";

type Item = { allergenId: string; quantity: number };

export function shortageLines(parent: {
  items: Item[];
  order: { items: (Item & { allergen: { code: string; name: string } })[] };
}, scheduled: Item[]) {
  return parent.order.items.map(item => {
    const shipped = parent.items.filter(line => line.allergenId === item.allergenId)
      .reduce((sum, line) => sum + line.quantity, 0);
    return {
      allergenId: item.allergenId, code: item.allergen.code, name: item.allergen.name,
      ordered: item.quantity, shipped, limit: item.quantity - shipped,
      current: scheduled.find(line => line.allergenId === item.allergenId)?.quantity ?? 0
    };
  }).filter(line => line.limit > 0);
}

type Change = {
  id: string;
  revision: number;
  reason: string;
  mode: "edit" | "cancel" | "restore";
  items: Item[];
};

export async function changeShortage(db: PrismaClient, actor: { id: string; role: UserRole }, input: Change) {
  const reason = input.reason.trim();
  if (!reason || reason.length > 500) throw new Error("INVALID_REASON");
  const restore = input.mode === "restore";
  const admin = actor.role === "ADMIN";
  if (!admin && (restore || !["ORDER_MANAGER", "SHIPMENT_MANAGER"].includes(actor.role))) throw new Error("FORBIDDEN");

  return runSerializableTransaction(db, async tx => {
    const order = await tx.order.findUnique({
      where: { id: input.id },
      include: {
        items: true,
        shipments: { where: { status: "SHIPPED", purpose: "ORDER" }, select: { id: true } },
        shortageFromShipment: { include: {
          items: true,
          order: { include: { items: { include: { allergen: true } } } }
        } }
      }
    });
    const parent = order?.shortageFromShipment;
    if (!order || order.origin !== "SHORTAGE_REORDER" || order.shortageRevision !== input.revision ||
        !parent || parent.status !== "SHIPPED" || parent.purpose !== "ORDER" || parent.order.status !== "SHIPPED" ||
        order.shipments.length || (restore ? order.status !== "CANCELLED" || !order.shortageAdjusted
          : !["RECEIVED", "READY_TO_SHIP"].includes(order.status))) throw new Error("SHORTAGE_CHANGED");

    const lines = shortageLines(parent, order.items);
    const values = new Map(input.items.map(item => [item.allergenId, item.quantity]));
    if (!lines.length || (input.mode === "edit" && (values.size !== lines.length || values.size !== input.items.length))) {
      throw new Error("SHORTAGE_CHANGED");
    }
    const changes = lines.map(line => {
      const quantity = input.mode === "cancel" ? 0 : restore ? line.current : values.get(line.allergenId);
      if (quantity === undefined || !Number.isInteger(quantity) || quantity < 0 || quantity > line.limit) {
        throw new Error("INVALID_SHORTAGE");
      }
      if (!admin && !line.current && quantity) throw new Error("FORBIDDEN");
      return { ...line, quantity };
    });
    const kept = changes.filter(line => line.quantity > 0);
    const cancelled = !kept.length;
    if (restore && cancelled) throw new Error("SHORTAGE_CHANGED");
    const differences = changes.filter(line => line.quantity !== (restore ? 0 : line.current));
    if (!differences.length) throw new Error("NO_CHANGE");
    const action = cancelled ? "CANCEL" : restore ? "RESTORE" : "UPDATE";
    await tx.order.update({
      where: { id: order.id },
      data: {
        status: cancelled ? "CANCELLED" : restore ? "RECEIVED" : order.status,
        shortageAdjusted: changes.some(line => line.quantity !== line.limit),
        shortageRevision: { increment: 1 },
        shortageReason: reason,
        // Keep the pre-cancellation lines for an exact restore.
        ...(!cancelled && !restore && { items: {
          deleteMany: {},
          create: kept.map(({ allergenId, quantity }) => ({ allergenId, quantity }))
        } })
      }
    });
    const detail = differences.map(line => `${line.code} ${restore ? 0 : line.current}→${line.quantity}`).join(", ");
    await tx.auditLog.create({ data: {
      action: `SHORTAGE_${action}`, entityType: "ORDER", entityId: order.id, actorId: actor.id,
      description: `${order.orderNo} 출고예정 (원주문 ${parent.order.orderNo}) ${detail} · ${reason}`
    } });
    return action;
  });
}
