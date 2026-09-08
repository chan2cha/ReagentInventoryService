import type { Prisma, ReceivingStatus } from "@prisma/client";
import { receivingHistoryFlags, receivingOriginLabel, receivingStatusLabel } from "@/domain/receiving";
import { prisma } from "@/lib/prisma";
import { PAGE_SIZE, pageMeta, type PaginatedResult } from "@/lib/pagination";
import { inclusiveDateRange } from "@/lib/date";
import {
  buildTableSearchWhere,
  tableSearchColumnOptions,
  type TableSearchColumnDefinition
} from "@/lib/table-search-filter";

const receivingSearchColumns = [
  { label: "시약명", value: "allergenName", where: (q: string) => ({ reagentLot: { is: { allergen: { is: { name: { contains: q, mode: "insensitive" as const } } } } } }) },
  { label: "시약 코드", value: "allergenCode", where: (q: string) => ({ reagentLot: { is: { allergen: { is: { code: { contains: q, mode: "insensitive" as const } } } } } }) },
  { label: "제조번호", value: "lotNo", where: (q: string) => ({ reagentLot: { is: { lotNo: { contains: q, mode: "insensitive" as const } } } }) },
  { label: "메모", value: "memo", where: (q: string) => ({ memo: { contains: q, mode: "insensitive" as const } }) },
  { label: "등록자", value: "creator", where: (q: string) => ({ creator: { is: { name: { contains: q, mode: "insensitive" as const } } } }) }
] satisfies readonly TableSearchColumnDefinition<Prisma.ReceivingWhereInput>[];

export const receivingSearchColumnOptions = tableSearchColumnOptions(receivingSearchColumns);

export type ReceivingStatusFilter = "ALL" | ReceivingStatus;

export type ReceivingRow = {
  id: string;
  allergenId: string;
  allergenCode: string;
  allergenName: string;
  lotNo: string;
  expirationDate: string;
  receivedDate: string;
  quantity: number;
  currentWarehouseQuantity: number;
  warehouse: string;
  memo: string;
  origin: "MANUAL" | "IMPORT" | "LEGACY";
  originLabel: string;
  status: "ACTIVE" | "CANCELLED";
  statusLabel: "정상" | "취소";
  creatorName: string;
  createdAt: string;
  cancellationReason: string;
  canEditIdentity: boolean;
  canEditInventory: boolean;
  canVoid: boolean;
};

function dateInput(date: Date) {
  return date.toISOString().slice(0, 10);
}

export function isReceivingStatusFilter(value: string): value is ReceivingStatusFilter {
  return ["ALL", "ACTIVE", "CANCELLED"].includes(value);
}

export async function getReceivingRows(
  requestedPage: number,
  filters: { q?: string; searchBy?: string; status?: ReceivingStatusFilter; warehouse?: string; from?: string; to?: string }
): Promise<PaginatedResult<ReceivingRow>> {
  const q = filters.q?.trim() ?? "";
  const receivedDate = inclusiveDateRange({ from: filters.from, to: filters.to });
  const where = {
    ...(filters.status && filters.status !== "ALL" ? { status: filters.status } : {}),
    ...(filters.warehouse ? { warehouse: filters.warehouse } : {}),
    ...(receivedDate ? { receivedDate } : {}),
    ...buildTableSearchWhere<Prisma.ReceivingWhereInput>(q, filters.searchBy, receivingSearchColumns)
  } satisfies Prisma.ReceivingWhereInput;
  const requestedSkip = (Math.max(1, requestedPage) - 1) * PAGE_SIZE;
  const query = {
    where,
    include: {
      creator: { select: { name: true } },
      reagentLot: {
        include: {
          allergen: { select: { code: true, name: true } },
          warehouseStocks: { select: { warehouse: true, quantity: true } },
          stockMovements: { select: { createdAt: true, refType: true } }
        }
      }
    },
    orderBy: [{ receivedDate: "desc" }, { createdAt: "desc" }, { id: "desc" }],
    skip: requestedSkip,
    take: PAGE_SIZE
  } satisfies Prisma.ReceivingFindManyArgs;
  const [total, initialRows] = await Promise.all([
    prisma.receiving.count({ where }),
    prisma.receiving.findMany(query)
  ]);
  const meta = pageMeta(requestedPage, total);
  const records = meta.skip === requestedSkip
    ? initialRows
    : await prisma.receiving.findMany({ ...query, skip: meta.skip });

  return {
    ...meta,
    rows: records.map((record) => {
      const lot = record.reagentLot;
      const history = receivingHistoryFlags(record.createdAt, lot.stockMovements);
      const active = record.status === "ACTIVE";

      return {
        id: record.id,
        allergenId: lot.allergenId,
        allergenCode: lot.allergen.code,
        allergenName: lot.allergen.name,
        lotNo: lot.lotNo,
        expirationDate: dateInput(lot.expirationDate),
        receivedDate: dateInput(record.receivedDate),
        quantity: record.quantity,
        currentWarehouseQuantity: lot.warehouseStocks.find((stock) => stock.warehouse === record.warehouse)?.quantity ?? 0,
        warehouse: record.warehouse,
        memo: record.memo ?? "",
        origin: record.origin,
        originLabel: receivingOriginLabel(record.origin),
        status: record.status,
        statusLabel: receivingStatusLabel(record.status),
        creatorName: record.creator?.name ?? "기존 데이터",
        createdAt: dateInput(record.createdAt),
        cancellationReason: record.cancellationReason ?? "",
        canEditIdentity: active && !history.hasSubsequentOperationalHistory,
        canEditInventory: active && !history.hasSubsequentOperationalHistory,
        canVoid: active && !history.hasSubsequentOperationalHistory
      };
    })
  };
}
