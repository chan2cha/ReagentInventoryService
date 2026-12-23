"use server";

import { Prisma } from "@prisma/client";
import { revalidatePath } from "next/cache";
import { normalizeOrderItems } from "@/domain/order-items";
import { requireRole } from "@/lib/auth";
import { redirectWithFlash } from "@/lib/flash-message";
import { formString } from "@/lib/form-data";
import { prisma } from "@/lib/prisma";

function refreshSets() {
  revalidatePath("/order-sets");
  revalidatePath("/orders/new");
}

export async function saveOrderSet(data: FormData) {
  await requireRole(["ADMIN", "ORDER_MANAGER"]);
  const name = formString(data, "name");
  const id = formString(data, "id");
  const ids = data.getAll("allergenId").map(String);
  const quantities = data.getAll("quantity").map(String);
  if (!name) return "세트명을 입력하세요.";
  if (!ids.length || ids.length !== quantities.length) return "구성 품목과 수량을 입력하세요.";
  let items;
  try {
    items = normalizeOrderItems(ids.map((allergenId, i) => ({ allergenId, quantity: quantities[i] })));
  } catch {
    return "시약을 선택하고 기본 수량을 1~2,147,483,647 사이의 정수로 입력하세요.";
  }
  if (items.length !== ids.length) return "같은 시약은 한 줄에 입력하세요.";
  const create = items.map((item, position) => ({ ...item, position }));
  try {
    const saved = await prisma.$transaction(async tx => {
      const active = await tx.allergen.count({ where: { id: { in: ids }, isActive: true } });
      if (active !== ids.length) return false;
      if (id) {
        await tx.orderSet.update({ where: { id }, data: { name, items: { deleteMany: {}, create } } });
      } else {
        await tx.orderSet.create({ data: { name, items: { create } } });
      }
      return true;
    }, { isolationLevel: "Serializable" });
    if (!saved) return "비활성 시약을 제거하거나 사용 중인 시약으로 변경하세요.";
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError) {
      if (error.code === "P2002") return "이미 등록된 세트명입니다.";
      if (error.code === "P2034") return "다른 변경과 겹쳤습니다. 다시 시도하세요.";
      if (error.code === "P2025") return "수정할 세트를 찾을 수 없습니다.";
    }
    throw error;
  }
  refreshSets();
  return null;
}

export async function setOrderSetActive(data: FormData) {
  await requireRole(["ADMIN", "ORDER_MANAGER"]);
  const id = formString(data, "id");
  const active = formString(data, "active");
  if (!id || !["true", "false"].includes(active)) throw new Error("세트 상태가 올바르지 않습니다.");
  const isActive = active === "true";
  const result = await prisma.orderSet.updateMany({
    where: { id, ...(isActive && { items: { some: {}, every: { allergen: { isActive: true } } } }) },
    data: { isActive }
  });
  const path = isActive ? "/order-sets?status=inactive" : "/order-sets";
  if (!result.count) return redirectWithFlash(path, "error", "세트와 구성 시약의 사용 상태를 확인하세요.");
  refreshSets();
  return redirectWithFlash(path, "success", isActive ? "세트를 활성화했습니다." : "세트를 비활성화했습니다.");
}
