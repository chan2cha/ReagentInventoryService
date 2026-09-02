"use server";

import { revalidatePath } from "next/cache";
import { unstable_rethrow } from "next/navigation";
import { requireRole } from "@/lib/auth";
import { redirectWithFlash } from "@/lib/flash-message";
import { formString } from "@/lib/form-data";
import { prisma } from "@/lib/prisma";
import { isActiveWarehouse } from "@/lib/warehouse-data";
import { updateReceivingRecord, voidReceivingRecord } from "@/services/receiving-service";

function formDate(value: string) {
  return new Date(`${value}T00:00:00.000Z`);
}

async function fail(message: string): Promise<never> {
  return redirectWithFlash("/receivings", "error", message);
}

function revalidateReceivingPaths() {
  ["/", "/lots", "/movements", "/receiving", "/receivings", "/shipments", "/replacements", "/exports"]
    .forEach((path) => revalidatePath(path));
}

export async function updateReceiving(formData: FormData) {
  const user = await requireRole(["ADMIN", "SHIPMENT_MANAGER"]);
  const receivingId = formString(formData, "receivingId");
  const allergenId = formString(formData, "allergenId");
  const lotNo = formString(formData, "lotNo");
  const quantityRaw = formString(formData, "quantity");
  const receivedDateRaw = formString(formData, "receivedDate");
  const expirationDateRaw = formString(formData, "expirationDate");
  const warehouse = formString(formData, "warehouse");
  const memo = formString(formData, "memo");
  const quantity = Number(quantityRaw);

  if (!receivingId) await fail("수정할 입고 건을 찾을 수 없습니다.");
  if (!allergenId || !lotNo) await fail("시약과 제조번호를 입력하세요.");
  if (!/^\d+$/.test(quantityRaw) || !Number.isSafeInteger(quantity) || quantity < 1) await fail("입고 수량은 1개 이상이어야 합니다.");
  if (!receivedDateRaw || !expirationDateRaw) await fail("입고일과 유통기한을 입력하세요.");
  if (!(await isActiveWarehouse(warehouse))) await fail("입고 창고를 다시 선택하세요.");

  const receivedDate = formDate(receivedDateRaw);
  const expirationDate = formDate(expirationDateRaw);
  if (Number.isNaN(receivedDate.getTime()) || Number.isNaN(expirationDate.getTime())) await fail("날짜 형식이 올바르지 않습니다.");
  if (expirationDate <= receivedDate) await fail("유통기한은 입고일보다 이후여야 합니다.");

  const allergen = await prisma.allergen.findFirst({ where: { id: allergenId, isActive: true }, select: { id: true } });
  if (!allergen) await fail("사용 중인 시약을 다시 선택하세요.");

  try {
    await updateReceivingRecord(prisma, {
      actorId: user.id,
      receivingId,
      allergenId,
      lotNo,
      quantity,
      receivedDate,
      expirationDate,
      warehouse,
      memo
    });
  } catch (error) {
    unstable_rethrow(error);
    const code = error instanceof Error ? error.message : "";
    if (code === "RECEIVING_NOT_FOUND") await fail("수정할 입고 건을 찾을 수 없습니다.");
    if (code === "RECEIVING_CANCELLED") await fail("취소된 입고 건은 수정할 수 없습니다.");
    if (code === "RECEIVING_IDENTITY_LOCKED") await fail("이 입고 이후 출고·재고조정·창고이동 이력이 있어 시약·제조번호·유통기한을 변경할 수 없습니다.");
    if (code === "RECEIVING_INVENTORY_LOCKED") await fail("출고·재고조정·창고이동 이력이 있어 입고 수량이나 창고를 변경할 수 없습니다.");
    if (code === "TRANSACTION_CONFLICT") await fail("다른 재고 처리와 겹쳤습니다. 잠시 후 다시 시도하세요.");
    if (typeof error === "object" && error !== null && "code" in error && error.code === "P2002") {
      await fail("동시에 같은 LOT 정보가 변경되었습니다. 목록을 새로 확인한 후 다시 시도하세요.");
    }
    await fail("입고 정보 수정 중 오류가 발생했습니다.");
  }

  revalidateReceivingPaths();
  await redirectWithFlash("/receivings", "success", "입고 정보와 재고 이력이 정정되었습니다.");
}

export async function voidReceiving(formData: FormData) {
  const user = await requireRole(["ADMIN"]);
  const receivingId = formString(formData, "receivingId");
  const reason = formString(formData, "reason");
  if (!receivingId) await fail("취소할 입고 건을 찾을 수 없습니다.");
  if (!reason) await fail("입고 취소 사유를 입력하세요.");

  try {
    await voidReceivingRecord(prisma, { actorId: user.id, receivingId, reason });
  } catch (error) {
    unstable_rethrow(error);
    const code = error instanceof Error ? error.message : "";
    if (code === "FORBIDDEN") await fail("입고 취소 권한이 없습니다.");
    if (code === "RECEIVING_NOT_FOUND") await fail("취소할 입고 건을 찾을 수 없습니다.");
    if (code === "RECEIVING_CANCELLED") await fail("이미 취소된 입고 건입니다.");
    if (code === "RECEIVING_VOID_LOCKED") await fail("출고·재고조정·창고이동 이력이 있어 이 입고 건을 취소할 수 없습니다.");
    if (code === "TRANSACTION_CONFLICT") await fail("다른 재고 처리와 겹쳤습니다. 잠시 후 다시 시도하세요.");
    await fail("입고 취소 중 오류가 발생했습니다.");
  }

  revalidateReceivingPaths();
  await redirectWithFlash("/receivings", "success", "입고 건이 취소되고 재고가 차감되었습니다.");
}
