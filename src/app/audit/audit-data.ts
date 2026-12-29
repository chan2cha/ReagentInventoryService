import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { PAGE_SIZE, pageMeta } from "@/lib/pagination";
import { inclusiveDateRange } from "@/lib/date";
import {
  buildTableSearchWhere,
  tableSearchColumnOptions,
  type TableSearchColumnDefinition
} from "@/lib/table-search-filter";

const auditSearchColumns = [
  { label: "작업", value: "action", where: auditActionWhere },
  { label: "대상", value: "entityType", where: (q: string) => ({ entityType: { contains: q, mode: "insensitive" as const } }) },
  { label: "상세 내용", value: "description", where: (q: string) => ({ description: { contains: q, mode: "insensitive" as const } }) },
  { label: "처리자", value: "actor", where: (q: string) => ({ actor: { is: { name: { contains: q, mode: "insensitive" as const } } } }) }
] satisfies readonly TableSearchColumnDefinition<Prisma.AuditLogWhereInput>[];

export const auditSearchColumnOptions = tableSearchColumnOptions(auditSearchColumns);

const actionLabels: Record<string, string> = {
  ORDER_CANCEL: "주문 취소",
  SHIPMENT_CREATE: "출고 처리",
  SHIPMENT_CANCEL: "출고 취소",
  SHIPMENT_UPDATE: "출고 정보 수정",
  SHIPMENT_ITEMS_UPDATE: "출고 품목 정정",
  REPLACEMENT_CONFIRM: "교환 확정",
  REPLACEMENT_EXCLUDE: "교환 제외",
  REPLACEMENT_UPDATE: "교환 정보 수정",
  REPLACEMENT_CANCEL: "교환 취소",
  REPLACEMENT_COMPLETE: "교환 출고 완료",
  REPLACEMENT_POLICY_UPDATE: "교환 기준 수정",
  ORDER_UPDATE_SHORTAGE_REORDER: "부족분 재주문 정정",
  SHORTAGE_UPDATE: "출고예정 수량 수정",
  SHORTAGE_CANCEL: "출고예정 전체 취소",
  SHORTAGE_RESTORE: "출고예정 복원",
  STOCK_TRANSFER: "창고 간 재고이동",
  USER_ACTIVATE: "사용자 활성화",
  USER_DEACTIVATE: "사용자 비활성화",
  USER_PASSWORD_RESET: "비밀번호 재설정",
  USER_CREATE: "사용자 등록",
  INVENTORY_EXPORT: "재고현황 엑셀 생성",
  MOVEMENT_EXPORT: "입출고이력 엑셀 생성",
  ORDER_EXPORT: "주문내역 엑셀 생성",
  BUSINESS_EXPORT: "업무자료 엑셀 생성",
  COMBINED_EXPORT: "업무자료 통합 엑셀 생성",
  RECEIVING_IMPORT: "입고 엑셀 일괄 등록",
  RECEIVING_CREATE: "입고 등록",
  RECEIVING_UPDATE: "입고 정정",
  RECEIVING_VOID: "입고 취소"
};

function auditActionWhere(q: string): Prisma.AuditLogWhereInput {
  const normalized = q.toLocaleLowerCase("ko-KR");
  const matchingActions = Object.entries(actionLabels)
    .filter(([, label]) => label.toLocaleLowerCase("ko-KR").includes(normalized))
    .map(([action]) => action);

  return matchingActions.length > 0
    ? { OR: [
        { action: { contains: q, mode: "insensitive" } },
        { action: { in: matchingActions } }
      ] }
    : { action: { contains: q, mode: "insensitive" } };
}

export async function getAuditRows(requestedPage: number, q = "", searchBy = "ALL", from = "", to = "") {
  const createdAt = inclusiveDateRange({ from, to }, "Asia/Seoul");
  const where = {
    ...buildTableSearchWhere<Prisma.AuditLogWhereInput>(q, searchBy, auditSearchColumns),
    ...(createdAt ? { createdAt } : {})
  };
  const requestedSkip = (Math.max(1, requestedPage) - 1) * PAGE_SIZE;
  const auditQuery = {
    where, include: { actor: { select: { name: true, loginId: true } } },
    orderBy: { createdAt: "desc" },
    skip: requestedSkip,
    take: PAGE_SIZE
  } satisfies Prisma.AuditLogFindManyArgs;
  const [total, initialRows] = await Promise.all([
    prisma.auditLog.count({ where }),
    prisma.auditLog.findMany(auditQuery)
  ]);
  const meta = pageMeta(requestedPage, total);
  const rows = meta.skip === requestedSkip
    ? initialRows
    : await prisma.auditLog.findMany({ ...auditQuery, skip: meta.skip });

  return { ...meta, rows: rows.map((row) => ({
    id: row.id,
    date: new Intl.DateTimeFormat("ko-KR", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Seoul" }).format(row.createdAt),
    action: actionLabels[row.action] ?? row.action,
    entityType: row.entityType,
    description: row.description,
    actor: `${row.actor.name} (${row.actor.loginId})`
  })) };
}
