"use server";

/** 출고와 출고 취소는 서비스 계층에서 재고 원장까지 함께 처리하도록 위임한다. */

import { revalidatePath } from "next/cache";
import { redirect, unstable_rethrow } from "next/navigation";
import { redirectWithFlash } from "@/lib/flash-message";
import { formString } from "@/lib/form-data";
import { requireRole } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { processShipment, reverseShipment, updateShipmentMemo, type ShipmentAllocationInput } from "@/services/shipment-service";
import { parseOrderImageUploads } from "@/domain/order-image";
import { ALL_SHIPMENT_WAREHOUSES } from "@/domain/warehouse";
import type { ShipmentCorrectionInput } from "@/domain/shipment-correction";
import { changeShortage } from "@/services/shortage-service";

const adjustedMessage = "출고예정 수량이 조정되었습니다. 원출고 수량 변경이나 삭제 전에 출고예정을 최초 부족분으로 복원하세요.";

export async function manageShortage(data: FormData) {
  const mode = formString(data, "mode");
  const path = "/shipments?ordersOrigin=" + (mode === "restore" ? "CANCELLED" : "SHORTAGE_REORDER");
  if (mode !== "edit" && mode !== "cancel" && mode !== "restore") return fail("처리 유형을 확인하세요.");
  let result;
  try {
    const user = await requireRole(["ADMIN", "ORDER_MANAGER", "SHIPMENT_MANAGER"]);
    const quantities = data.getAll("quantity");
    result = await changeShortage(prisma, user, {
      mode, id: formString(data, "orderId"), reason: formString(data, "reason"),
      revision: Number(formString(data, "revision") || "invalid"),
      items: data.getAll("allergenId").map((id, i) => ({
        allergenId: String(id), quantity: Number(quantities[i] || "invalid")
      }))
    });
  } catch (error) {
    unstable_rethrow(error);
    const messages: Record<string, string> = {
      INVALID_REASON: "사유를 1~500자로 입력하세요.",
      INVALID_SHORTAGE: "수량은 0부터 최초 미출고 수량까지 입력하세요.",
      FORBIDDEN: "처리 권한이 없습니다. 취소 복원은 관리자만 가능합니다.",
      NO_CHANGE: "변경된 수량이 없습니다.",
      SHORTAGE_CHANGED: "주문 상태 또는 품목이 변경되었습니다. 최신 내용을 확인하세요."
    };
    return redirectWithFlash(path, "error", messages[error instanceof Error ? error.message : ""] ?? "처리하지 못했습니다. 최신 내용을 확인하고 다시 시도하세요.");
  }
  revalidatePath("/shipments");
  revalidatePath("/");
  revalidatePath("/audit");
  return redirectWithFlash("/shipments?ordersOrigin=SHORTAGE_REORDER", "success",
    result === "CANCEL" ? "출고예정을 취소했습니다." : result === "RESTORE" ? "출고예정을 복원했습니다." : "출고예정을 수정했습니다.");
}

async function fail(message: string): Promise<never> {
  return redirectWithFlash("/shipments", "error", message);
}

function safeErrorDetails(error: unknown) {
  const record = typeof error === "object" && error !== null
    ? error as { code?: unknown; cause?: unknown }
    : null;
  const cause = record?.cause && typeof record.cause === "object"
    ? record.cause as { code?: unknown }
    : null;
  const redactUrls = (value: string) => value.replace(
    /postgres(?:ql)?:\/\/[^\s]+/gi,
    "[REDACTED_DATABASE_URL]"
  );

  return {
    name: error instanceof Error ? error.name : typeof error,
    message: error instanceof Error ? redactUrls(error.message) : "Non-Error thrown",
    code: typeof record?.code === "string" ? record.code : undefined,
    causeCode: typeof cause?.code === "string" ? cause.code : undefined
  };
}

export async function shipOrder(formData: FormData) {
  return confirmShipment(formData);
}

export async function updateShipment(formData: FormData) {
  const shipmentId = formString(formData, "shipmentId");
  const memo = formString(formData, "memo");
  const shipmentDate = formData.has("shipmentDate") ? formString(formData, "shipmentDate") : undefined;

  if (!shipmentId) await fail("수정할 출고 건을 찾을 수 없습니다.");

  try {
    const user = await requireRole(["ADMIN", "SHIPMENT_MANAGER"]);
    const removeImage = formString(formData, "removeImage") === "1";
    const uploadedImage = await parseOrderImageUploads(formData.getAll("image"));
    if (removeImage && uploadedImage) throw new Error("ORDER_IMAGE_ACTION_CONFLICT");
    const image = uploadedImage ?? (removeImage ? null : undefined);
    let correction: ShipmentCorrectionInput | undefined;
    if (formData.has("shipmentItemsSnapshot")) {
      const snapshot = formString(formData, "shipmentItemsSnapshot");
      const itemIds = formData.getAll("correctionOrderItemId");
      const stockIds = formData.getAll("correctionStockId");
      const quantities = formData.getAll("correctionQuantity");
      if (!snapshot || !itemIds.length || itemIds.length !== stockIds.length || itemIds.length !== quantities.length) throw new Error("INVALID_ALLOCATION");
      correction = { snapshot, allocations: itemIds.map((itemId, index) => {
        const stockId = typeof stockIds[index] === "string" ? String(stockIds[index]) : "";
        const separator = stockId.lastIndexOf(":");
        const quantityText = quantities[index];
        const quantity = typeof quantityText === "string" && /^\d+$/.test(quantityText) ? Number(quantityText) : 0;
        if (typeof itemId !== "string" || !itemId || separator < 1 || separator === stockId.length - 1 || !Number.isSafeInteger(quantity) || quantity < 1) throw new Error("INVALID_ALLOCATION");
        return { orderItemId: itemId, lotId: stockId.slice(0, separator), warehouse: stockId.slice(separator + 1), quantity };
      }) };
    }
    if (correction) await updateShipmentMemo(prisma, shipmentId, user.id, memo || null, image, shipmentDate, correction);
    else await updateShipmentMemo(prisma, shipmentId, user.id, memo || null, image, shipmentDate);
  } catch (error) {
    unstable_rethrow(error);
    if (error instanceof Error && error.message === "ORDER_IMAGE_SIZE_INVALID") await fail("주문 이미지는 3MB 이하의 파일만 첨부할 수 있습니다.");
    if (error instanceof Error && error.message === "ORDER_IMAGE_NAME_INVALID") await fail("주문 이미지 파일명이 올바르지 않거나 너무 깁니다.");
    if (error instanceof Error && error.message === "ORDER_IMAGE_ACTION_CONFLICT") await fail("이미지 교체와 삭제를 동시에 요청할 수 없습니다.");
    if (error instanceof Error && error.message.startsWith("ORDER_IMAGE_")) await fail("실제 JPG, PNG 또는 WebP 이미지 파일만 첨부할 수 있습니다.");
    if (error instanceof Error && error.message === "FORBIDDEN") await fail("출고 수정 권한이 없습니다.");
    if (error instanceof Error && error.message === "SHIPMENT_NOT_FOUND") await fail("출고 건을 찾을 수 없습니다.");
    if (error instanceof Error && error.message === "SHIPMENT_ALREADY_CANCELLED") await fail("삭제된 출고 건은 수정할 수 없습니다.");
    if (error instanceof Error && error.message === "SHIPMENT_NOT_EDITABLE") await fail("수정할 수 없는 출고 건입니다.");
    if (error instanceof Error && error.message === "SHIPMENT_MEMO_TOO_LONG") await fail("출고 메모는 500자 이하로 입력하세요.");
    if (error instanceof Error && error.message === "SHIPMENT_DATE_INVALID") await fail("실제 출고일을 올바른 날짜로 입력하세요.");
    if (error instanceof Error && error.message === "SHIPMENT_DATE_FUTURE") await fail("실제 출고일은 오늘 이후일 수 없습니다.");
    if (error instanceof Error && error.message === "INVALID_ALLOCATION") await fail("원주문 품목, 제조번호, 창고 및 출고 수량을 확인하세요.");
    if (error instanceof Error && error.message === "NO_ALLOCATIONS") await fail("한 개 이상의 출고 품목이 필요합니다.");
    if (error instanceof Error && error.message === "SHIPMENT_QUANTITY_EXCEEDS_ORDER") await fail("품목별 출고 수량은 원주문 수량을 초과할 수 없습니다.");
    if (error instanceof Error && error.message === "PARTIAL_SHIPMENT_MEMO_REQUIRED") await fail("부분 출고로 정정할 때는 출고 메모를 입력하세요.");
    if (error instanceof Error && error.message === "SHIPMENT_ITEMS_CHANGED") await fail("다른 사용자가 출고 품목을 수정했습니다. 목록을 새로 확인하세요.");
    if (error instanceof Error && error.message === "SHIPMENT_REPLACEMENT_LINKED") await fail("교환 이력이 등록된 출고는 품목을 수정할 수 없습니다.");
    if (error instanceof Error && error.message === "SHORTAGE_ADJUSTED") await fail(adjustedMessage);
    if (error instanceof Error && error.message === "SHORTAGE_REORDER_ALREADY_SHIPPED") await fail("부족분 출고를 먼저 취소한 후 품목을 수정하세요.");
    if (error instanceof Error && error.message === "SHIPMENT_RESTORE_WAREHOUSE_INACTIVE") await fail("복구할 재고의 기존 창고를 먼저 활성화하세요.");
    if (error instanceof Error && error.message === "ALLOCATION_UNAVAILABLE") await fail("선택한 LOT의 재고 또는 출고 가능 상태가 변경되었습니다.");
    if (error instanceof Error && error.message.startsWith("SHIPMENT_DATE_LOT_INVALID:")) {
      await fail(`제조번호 ${error.message.slice("SHIPMENT_DATE_LOT_INVALID:".length)}의 입고일 또는 유통기한에 맞는 출고일을 선택하세요.`);
    }
    if (error instanceof Error && error.message === "TRANSACTION_CONFLICT") await fail("다른 재고 처리와 겹쳤습니다. 잠시 후 다시 시도하세요.");
    if (error instanceof Error && error.message === "TRANSACTION_TIMEOUT") await fail("출고 수정 처리 시간이 초과되었습니다. 잠시 후 다시 시도하세요.");
    await fail("출고 수정 중 오류가 발생했습니다. 연결 상태를 확인하세요.");
  }

  revalidatePath("/");
  revalidatePath("/lots");
  revalidatePath("/movements");
  revalidatePath("/orders");
  revalidatePath("/shipments");
  revalidatePath("/replacements");
  await redirectWithFlash("/shipments", "success", "출고 정보가 수정되었습니다.");
}

export async function confirmShipment(formData: FormData) {
  const user = await requireRole(["ADMIN", "SHIPMENT_MANAGER"]);
  const orderId = formString(formData, "orderId");
  const shipmentMemo = formString(formData, "shipmentMemo");
  const shipmentDate = formString(formData, "shipmentDate");
  const shipmentWarehouse = formData.has("shipmentWarehouse") ? formString(formData, "shipmentWarehouse") : ALL_SHIPMENT_WAREHOUSES;
  const lotIds = formData.getAll("lotId");
  const warehouses = formData.getAll("warehouse");
  const quantities = formData.getAll("quantity");
  const shipmentItemIds = formData.getAll("shipmentItemId");
  const shipmentItemWarehouses = formData.getAll("shipmentItemWarehouse");
  const allocationItemIds = formData.getAll("allocationItemId");
  const hasItemWarehouseSelections = shipmentItemIds.length > 0 || shipmentItemWarehouses.length > 0 || allocationItemIds.length > 0;

  if (!orderId) {
    await fail("출고 처리할 주문을 찾을 수 없습니다.");
  }

  if (!shipmentDate) await fail("실제 출고일을 입력하세요.");
  if (!shipmentWarehouse) await fail("출고 창고를 선택하세요.");

  if (
    lotIds.length !== quantities.length ||
    lotIds.length !== warehouses.length ||
    lotIds.length === 0
  ) {
    await fail("출고 LOT 배정 정보를 확인하세요.");
  }

  const warehousesByItem = new Map<string, string>();
  if (hasItemWarehouseSelections) {
    if (shipmentItemIds.length !== shipmentItemWarehouses.length || allocationItemIds.length !== lotIds.length) {
      await fail("품목별 출고 창고 선택 정보를 확인하세요.");
    }
    for (let index = 0; index < shipmentItemIds.length; index += 1) {
      const itemId = shipmentItemIds[index];
      const warehouse = shipmentItemWarehouses[index];
      if (typeof itemId !== "string" || !itemId || typeof warehouse !== "string" || !warehouse || warehousesByItem.has(itemId)) {
        return fail("품목별 출고 창고를 선택하세요.");
      }
      warehousesByItem.set(itemId, warehouse);
    }
  }

  if (shipmentMemo.length > 500) {
    await fail("출고 메모는 500자 이하로 입력하세요.");
  }

  const allocations: ShipmentAllocationInput[] = [];
  for (let index = 0; index < lotIds.length; index += 1) {
    const lotValue = lotIds[index];
    const warehouseValue = warehouses[index];
    const quantityValue = quantities[index];
    const lotId = typeof lotValue === "string" ? lotValue : "";
    const warehouse = typeof warehouseValue === "string" ? warehouseValue : "";
    const quantityText = typeof quantityValue === "string" ? quantityValue : "";
    const quantity = Number(quantityText);
    if (!lotId || !warehouse || !Number.isInteger(quantity) || quantity < 0) {
      await fail("출고 수량은 0 이상의 정수로 입력하세요.");
    }
    if (quantity > 0) {
      const allocationItemId = allocationItemIds[index];
      if (hasItemWarehouseSelections) {
        const orderItemId = typeof allocationItemId === "string" ? allocationItemId : "";
        const selectedWarehouse = warehousesByItem.get(orderItemId);
        if (!selectedWarehouse || (selectedWarehouse !== ALL_SHIPMENT_WAREHOUSES && selectedWarehouse !== warehouse)) {
          await fail("품목별 선택한 출고 창고와 LOT 배정 창고가 일치하지 않습니다.");
        }
        allocations.push({ lotId, warehouse, quantity, orderItemId });
      } else {
        allocations.push({ lotId, warehouse, quantity });
      }
    }
  }

  if (!hasItemWarehouseSelections && shipmentWarehouse !== ALL_SHIPMENT_WAREHOUSES && allocations.some((allocation) => allocation.warehouse !== shipmentWarehouse)) {
    await fail("선택한 출고 창고와 LOT 배정 창고가 일치하지 않습니다.");
  }

  let shortageOrderNo: string | null = null;
  try {
    const shipment = await processShipment(
      prisma,
      orderId,
      user.id,
      undefined,
      allocations,
      shipmentMemo || undefined,
      shipmentDate,
      Number(formString(formData, "shortageRevision") || "0")
    );
    shortageOrderNo = shipment.shortageOrder?.orderNo ?? null;
  } catch (error) {
    unstable_rethrow(error);
    if (error instanceof Error && error.message === "SHORTAGE_CHANGED") await fail("출고예정이 변경되었습니다. 최신 수량으로 다시 배정하세요.");

    if (error instanceof Error && error.message === "FORBIDDEN") {
      await fail("출고 처리 권한이 없습니다.");
    }

    if (error instanceof Error && error.message === "ORDER_NOT_FOUND") {
      await fail("주문을 찾을 수 없습니다.");
    }

    if (error instanceof Error && error.message === "ORDER_ALREADY_SHIPPED") {
      await fail("이미 출고 완료된 주문입니다.");
    }

    if (error instanceof Error && error.message === "ORDER_CANCELLED") {
      await fail("취소된 주문은 출고할 수 없습니다.");
    }

    if (error instanceof Error && error.message === "SHIPMENT_DATE_INVALID") {
      await fail("실제 출고일을 올바른 날짜로 입력하세요.");
    }

    if (error instanceof Error && error.message === "SHIPMENT_DATE_FUTURE") {
      await fail("실제 출고일은 오늘 이후일 수 없습니다.");
    }

    if (error instanceof Error && error.message.startsWith("INSUFFICIENT_STOCK:")) {
      const code = error.message.split(":")[1];
      await fail(`${code} 시약의 출고 가능 재고가 부족합니다.`);
    }

    if (error instanceof Error && error.message === "NO_ALLOCATIONS") {
      await fail("출고 가능한 재고가 없습니다. 재고를 입고한 후 다시 시도해 주세요.");
    }

    if (error instanceof Error && error.message.startsWith("ALLOCATION_QUANTITY_MISMATCH:")) {
      const code = error.message.split(":")[1];
      await fail(`${code} 시약의 LOT별 출고 수량 합계가 주문 수량과 다릅니다.`);
    }

    if (error instanceof Error && error.message === "INVALID_ALLOCATION") {
      await fail("선택한 LOT가 주문 품목과 일치하지 않습니다.");
    }

    if (error instanceof Error && error.message === "ALLOCATION_UNAVAILABLE") {
      await fail("선택한 LOT의 재고 또는 출고 가능 상태가 변경되었습니다. 배정안을 다시 확인하세요.");
    }

    if (error instanceof Error && error.message === "SHIPMENT_MEMO_TOO_LONG") {
      await fail("출고 메모는 500자 이하로 입력하세요.");
    }

    if (error instanceof Error && error.message === "PARTIAL_SHIPMENT_MEMO_REQUIRED") {
      await fail("부분 출고 시에는 출고 메모를 반드시 입력하세요.");
    }

    if (error instanceof Error && error.message === "TRANSACTION_CONFLICT") {
      await fail("다른 재고 처리와 겹쳤습니다. 잠시 후 다시 시도하세요.");
    }

    if (error instanceof Error && error.message === "TRANSACTION_TIMEOUT") {
      console.error("SHIPMENT_PROCESS_TIMEOUT", {
        orderId,
        allocationCount: allocations.length,
        error: safeErrorDetails(error)
      });
      await fail("출고 품목이 많아 처리 시간이 초과되었습니다. 잠시 후 다시 시도하세요.");
    }

    console.error("SHIPMENT_PROCESS_FAILED", {
      orderId,
      allocationCount: allocations.length,
      error: safeErrorDetails(error)
    });
    await fail("출고 처리 중 오류가 발생했습니다. 연결 상태를 확인하세요.");
  }

  revalidatePath("/");
  revalidatePath("/lots");
  revalidatePath("/movements");
  revalidatePath("/orders");
  revalidatePath("/shipments");
  await redirectWithFlash(
    "/shipments",
    "success",
    shortageOrderNo
      ? `부분 출고가 완료되었고 부족분 재주문 ${shortageOrderNo}이 생성되었습니다.`
      : "정상 출고가 완료되었습니다."
  );
}

export async function cancelShipment(formData: FormData) {
  const shipmentId = formString(formData, "shipmentId");
  const reason = formString(formData, "reason");

  if (!shipmentId) {
    await fail("취소할 출고 건을 찾을 수 없습니다.");
  }

  if (!reason) {
    await fail("출고 취소 사유를 입력하세요.");
  }

  try {
    const user = await requireRole(["ADMIN", "SHIPMENT_MANAGER"]);
    await reverseShipment(prisma, shipmentId, user.id, reason);
  } catch (error) {
    unstable_rethrow(error);

    if (error instanceof Error && error.message === "FORBIDDEN") {
      await fail("출고 취소 권한이 없습니다.");
    }

    if (error instanceof Error && error.message === "SHIPMENT_NOT_FOUND") {
      await fail("출고 건을 찾을 수 없습니다.");
    }

    if (error instanceof Error && error.message === "SHIPMENT_ALREADY_CANCELLED") {
      await fail("이미 취소된 출고 건입니다.");
    }

    if (error instanceof Error && error.message === "SHORTAGE_ADJUSTED") await fail(adjustedMessage);
    if (error instanceof Error && error.message === "SHORTAGE_REORDER_ALREADY_SHIPPED") {
      await fail("부족분 재주문이 이미 출고되어 원출고를 취소할 수 없습니다. 부족분 출고를 먼저 취소하세요.");
    }

    if (error instanceof Error && error.message === "SHIPMENT_REPLACEMENT_LINKED") await fail("연결된 교환을 먼저 취소하세요.");

    if (error instanceof Error && error.message === "TRANSACTION_CONFLICT") {
      await fail("다른 재고 처리와 겹쳤습니다. 잠시 후 다시 시도하세요.");
    }

    await fail("출고 취소 중 오류가 발생했습니다. 연결 상태를 확인하세요.");
  }

  revalidatePath("/");
  revalidatePath("/lots");
  revalidatePath("/movements");
  revalidatePath("/orders");
  revalidatePath("/shipments");
  await redirectWithFlash("/shipments", "success", "출고가 취소되고 재고가 복구되었습니다.");
}
