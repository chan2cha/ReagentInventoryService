import { prisma } from "@/lib/prisma";

export function getOrderSets(active: boolean, forOrder = false) {
  return prisma.orderSet.findMany({
    where: {
      isActive: active,
      ...(forOrder && { items: { some: {}, every: { allergen: { isActive: true } } } })
    },
    orderBy: { name: "asc" },
    include: { items: {
      orderBy: { position: "asc" },
      select: { allergenId: true, quantity: true, allergen: { select: { name: true, code: true, isActive: true } } }
    } }
  });
}
