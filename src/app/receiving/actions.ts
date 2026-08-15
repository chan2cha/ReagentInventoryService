"use server";

/** 입고 LOT 생성과 입고 원장 기록을 같은 트랜잭션으로 수행하는 서버 액션이다. */

import { revalidatePath } from "next/cache";
import { redirect, unstable_rethrow } from "next/navigation";
import { requireRole } from "@/lib/auth";
import { redirectWithFlash } from "@/lib/flash-message";
import { formString } from "@/lib/form-data";
import { prisma } from "@/lib/prisma";
import { isActiveWarehouse } from "@/lib/warehouse-data";
import {
  parseReceivingWorkbook,
  RECEIVING_IMPORT_FILE_LIMIT,
  ReceivingImportError
} from "@/domain/receiving-import";
import { registerReceiving } from "@/services/receiving-service";

function formDate(value: string) {
  return new Date(`${value}T00:00:00.000Z`);
}

async function fail(message: string): Promise<never> {
  return redirectWithFlash("/receiving", "error", message);
}

export async function createReceivingLot(formData: FormData) {
  const user = await requireRole(["ADMIN", "SHIPMENT_MANAGER"]);
  const allergenId = formString(formData, "allergenId");
  const lotNo = formString(formData, "lotNo");
  const quantityRaw = formString(formData, "quantity");
  const receivedDateRaw = formString(formData, "receivedDate");
  const expirationDateRaw = formString(formData, "expirationDate");
  const warehouseRaw = formString(formData, "warehouse") || "FINISHED_GOODS";
  const memo = formString(formData, "memo");
  const quantity = Number(quantityRaw);

  if (!allergenId) {
    await fail("시약을 선택하세요.");
  }

  if (!lotNo) {
    await fail("제조번호를 입력하세요.");
  }

  if (!/^\d+$/.test(quantityRaw) || !Number.isSafeInteger(quantity) || quantity < 1) {
    await fail("입고 수량은 1개 이상이어야 합니다.");
  }

  if (!receivedDateRaw || !expirationDateRaw) {
    await fail("입고일과 유통기한을 입력하세요.");
  }

  if (!(await isActiveWarehouse(warehouseRaw))) {
    return fail("입고 창고를 다시 선택하세요.");
  }

  const receivedDate = formDate(receivedDateRaw);
  const expirationDate = formDate(expirationDateRaw);

  if (Number.isNaN(receivedDate.getTime()) || Number.isNaN(expirationDate.getTime())) {
    await fail("날짜 형식이 올바르지 않습니다.");
  }

  if (expirationDate <= receivedDate) {
    await fail("유통기한은 입고일보다 이후여야 합니다.");
  }

  try {
    await prisma.$transaction(async (tx) => {
      const allergen = await tx.allergen.findFirst({
        where: {
          id: allergenId,
          isActive: true
        }
      });

      if (!allergen) {
        throw new Error("ALLERGEN_NOT_FOUND");
      }

      const receiving = await registerReceiving(tx, {
        actorId: user.id,
        allergenId,
        lotNo,
        quantity,
        receivedDate,
        expirationDate,
        warehouse: warehouseRaw,
        memo,
        origin: "MANUAL"
      });
      await tx.auditLog.create({
        data: {
          action: "RECEIVING_CREATE",
          entityType: "RECEIVING",
          entityId: receiving.id,
          description: `${lotNo} ${quantity}개 입고 등록`,
          actorId: user.id
        }
      });
    }, { isolationLevel: "Serializable" });
  } catch (error) {
    unstable_rethrow(error);

    if (error instanceof Error && error.message === "FORBIDDEN") {
      await fail("입고 등록 권한이 없습니다.");
    }

    if (error instanceof Error && error.message === "ALLERGEN_NOT_FOUND") {
      await fail("사용 중인 시약을 찾을 수 없습니다.");
    }

    await fail("입고 저장 중 오류가 발생했습니다. 연결 상태를 확인하세요.");
  }

  revalidatePath("/lots");
  revalidatePath("/movements");
  revalidatePath("/receiving");
  revalidatePath("/receivings");
  revalidatePath("/shipments");
  revalidatePath("/replacements");
  redirect("/receivings");
}

export async function importReceivingLots(formData: FormData) {
  const user = await requireRole(["ADMIN", "SHIPMENT_MANAGER"]);
  const file = formData.get("file");

  if (typeof file === "string" || file === null || file.size === 0) {
    return fail("등록할 엑셀 파일을 선택하세요.");
  }
  if (!file.name.toLowerCase().endsWith(".xlsx")) {
    await fail(".xlsx 형식의 엑셀 파일만 등록할 수 있습니다.");
  }
  if (file.size > RECEIVING_IMPORT_FILE_LIMIT) {
    await fail("엑셀 파일은 3MB 이하만 등록할 수 있습니다.");
  }

  try {
    const rows = await parseReceivingWorkbook(await file.arrayBuffer());
    const allergenNames = [...new Set(rows.map((row) => row.allergenName))];
    const warehouseNames = [...new Set(rows.map((row) => row.warehouseName))];

    await prisma.$transaction(async (tx) => {
      const [allergens, warehouses] = await Promise.all([
        tx.allergen.findMany({
          where: { name: { in: allergenNames }, isActive: true },
          select: { id: true, name: true }
        }),
        tx.warehouse.findMany({
          where: { name: { in: warehouseNames }, isActive: true },
          select: { code: true, name: true }
        })
      ]);
      const allergenByName = new Map<string, string>();
      const duplicateAllergenNames = new Set<string>();
      for (const allergen of allergens) {
        if (allergenByName.has(allergen.name)) duplicateAllergenNames.add(allergen.name);
        allergenByName.set(allergen.name, allergen.id);
      }
      const warehouseCodeByName = new Map(warehouses.map((warehouse) => [warehouse.name, warehouse.code]));
      for (const row of rows) {
        if (duplicateAllergenNames.has(row.allergenName)) {
          throw new ReceivingImportError(`${row.rowNumber}행 시약명: 같은 이름의 시약이 여러 개입니다. 시약 정보를 정리한 후 다시 시도하세요.`);
        }
        const allergenId = allergenByName.get(row.allergenName);
        if (!allergenId) {
          throw new ReceivingImportError(`${row.rowNumber}행 시약명: 사용 중인 시약을 찾을 수 없습니다.`);
        }
        if (!warehouseCodeByName.has(row.warehouseName)) {
          throw new ReceivingImportError(`${row.rowNumber}행 입고창고명: 사용 중인 창고를 찾을 수 없습니다.`);
        }
      }

      for (const row of rows) {
        await registerReceiving(tx, {
          actorId: user.id,
          allergenId: allergenByName.get(row.allergenName)!,
          lotNo: row.lotNo,
          quantity: row.quantity,
          receivedDate: row.receivedDate,
          expirationDate: row.expirationDate,
          warehouse: warehouseCodeByName.get(row.warehouseName)!,
          memo: row.memo,
          origin: "IMPORT"
        });
      }

      await tx.auditLog.create({
        data: {
          action: "RECEIVING_IMPORT",
          entityType: "RECEIVING",
          description: `입고 엑셀 일괄 등록 ${rows.length}건 (${file.name.slice(0, 120)})`,
          actorId: user.id
        }
      });
    }, { isolationLevel: "Serializable", maxWait: 5_000, timeout: 20_000 });

    revalidatePath("/lots");
    revalidatePath("/movements");
    revalidatePath("/receiving");
    revalidatePath("/receivings");
    revalidatePath("/shipments");
    revalidatePath("/replacements");
    return redirectWithFlash("/receivings", "success", `${rows.length}건의 입고를 일괄 등록했습니다.`);
  } catch (error) {
    unstable_rethrow(error);
    if (error instanceof ReceivingImportError) await fail(error.message);
    if (typeof error === "object" && error !== null && "code" in error && error.code === "P2002") {
      await fail("동시에 같은 LOT가 등록되어 충돌했습니다. 잠시 후 다시 시도하세요.");
    }
    await fail("엑셀 입고 등록 중 오류가 발생했습니다. 파일과 연결 상태를 확인하세요.");
  }
}
