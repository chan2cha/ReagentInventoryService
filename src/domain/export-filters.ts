import type { Prisma } from "@prisma/client";
/** 목록과 내보내기가 동일한 필터 기준을 쓰도록 Prisma 조건을 한곳에서 만든다. */
import {
  isStockMovementKind,
  type StockMovementKind
} from "./stock-movement-presentation";
import {
  isLotStatusFilter,
  type LotStatusFilter,
  type LotStatusKind
} from "./lot-status";
import type { WarehouseKind } from "./warehouse";
import { isOrderStatusKind, type OrderStatusKind } from "./order-status";
import { addDateOnlyDays, dateOnlyUtc, inclusiveDateRange, koreaDateKey } from "../lib/date";
import {
  buildTableSearchWhere,
  tableSearchColumnOptions,
  type TableSearchColumnDefinition
} from "../lib/table-search-filter";

const KOREA_OFFSET_MS = 9 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const DATE_KEY_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

export type LotQueryFilters = {
  expirationFrom?: string;
  expirationTo?: string;
  q?: string;
  receivedFrom?: string;
  receivedTo?: string;
  searchBy?: string;
  status?: string;
  warehouse?: string;
};

export type MovementQueryFilters = {
  q?: string;
  searchBy?: string;
  from?: string;
  to?: string;
  type?: string;
  warehouse?: string;
};

export type OrderQueryFilters = {
  q?: string;
  searchBy?: string;
  from?: string;
  to?: string;
  status?: string;
};

function normalizedQuery(q?: string) {
  return q?.trim() ?? "";
}

const lotSearchColumns = [
  { label: "시약명", value: "allergenName", where: (q: string) => ({ reagentLot: { is: { allergen: { is: { name: { contains: q, mode: "insensitive" as const } } } } } }) },
  { label: "시약 코드", value: "allergenCode", where: (q: string) => ({ reagentLot: { is: { allergen: { is: { code: { contains: q, mode: "insensitive" as const } } } } } }) },
  { label: "제조번호", value: "lotNo", where: (q: string) => ({ reagentLot: { is: { lotNo: { contains: q, mode: "insensitive" as const } } } }) }
] satisfies readonly TableSearchColumnDefinition<Prisma.WarehouseStockWhereInput>[];

export const lotSearchColumnOptions = tableSearchColumnOptions(lotSearchColumns);

const movementSearchColumns = [
  { label: "시약명", value: "allergenName", where: (q: string) => ({ reagentLot: { is: { allergen: { is: { name: { contains: q, mode: "insensitive" as const } } } } } }) },
  { label: "시약 코드", value: "allergenCode", where: (q: string) => ({ reagentLot: { is: { allergen: { is: { code: { contains: q, mode: "insensitive" as const } } } } } }) },
  { label: "제조번호", value: "lotNo", where: (q: string) => ({ reagentLot: { is: { lotNo: { contains: q, mode: "insensitive" as const } } } }) },
  { label: "메모", value: "reason", where: (q: string) => ({ reason: { contains: q, mode: "insensitive" as const } }) }
] satisfies readonly TableSearchColumnDefinition<Prisma.StockMovementWhereInput>[];

export const movementSearchColumnOptions = tableSearchColumnOptions(movementSearchColumns);

const orderSearchColumns = [
  { label: "주문번호", value: "orderNo", where: (q: string) => ({ orderNo: { contains: q, mode: "insensitive" as const } }) },
  { label: "거래처", value: "clientName", where: (q: string) => ({ client: { is: { name: { contains: q, mode: "insensitive" as const } } } }) },
  { label: "거래처 담당자", value: "clientManager", where: (q: string) => ({ client: { is: { managerName: { contains: q, mode: "insensitive" as const } } } }) },
  { label: "처리자", value: "processor", where: (q: string) => ({ creator: { is: { name: { contains: q, mode: "insensitive" as const } } } }) },
  { label: "시약명", value: "allergenName", where: (q: string) => ({ items: { some: { allergen: { is: { name: { contains: q, mode: "insensitive" as const } } } } } }) },
  { label: "시약 코드", value: "allergenCode", where: (q: string) => ({ items: { some: { allergen: { is: { code: { contains: q, mode: "insensitive" as const } } } } } }) },
  { label: "메모", value: "memo", where: (q: string) => ({ memo: { contains: q, mode: "insensitive" as const } }) }
] satisfies readonly TableSearchColumnDefinition<Prisma.OrderWhereInput>[];

export const orderSearchColumnOptions = tableSearchColumnOptions(orderSearchColumns);

function parseKoreaDateStart(value: string, field: "from" | "to") {
  const normalized = value.trim();
  const match = DATE_KEY_PATTERN.exec(normalized);

  if (!match) {
    throw new Error(`EXPORT_FILTER_${field.toUpperCase()}_INVALID`);
  }

  const [, yearText, monthText, dayText] = match;
  const year = Number(yearText);
  const month = Number(monthText);
  const day = Number(dayText);
  const dateOnlyUtc = new Date(Date.UTC(year, month - 1, day));

  if (
    year < 1000 ||
    dateOnlyUtc.getUTCFullYear() !== year ||
    dateOnlyUtc.getUTCMonth() !== month - 1 ||
    dateOnlyUtc.getUTCDate() !== day
  ) {
    throw new Error(`EXPORT_FILTER_${field.toUpperCase()}_INVALID`);
  }

  return new Date(dateOnlyUtc.getTime() - KOREA_OFFSET_MS);
}

function normalizedMovementType(value?: string): StockMovementKind | undefined {
  const normalized = value?.trim() ?? "";

  if (!normalized) {
    return undefined;
  }

  if (!isStockMovementKind(normalized)) {
    throw new Error("EXPORT_FILTER_TYPE_INVALID");
  }

  return normalized;
}

export function normalizedOrderStatus(value?: string): OrderStatusKind | undefined {
  const normalized = value?.trim() ?? "";

  if (!normalized || normalized === "ALL") {
    return undefined;
  }

  if (!isOrderStatusKind(normalized)) {
    throw new Error("EXPORT_FILTER_ORDER_STATUS_INVALID");
  }

  return normalized;
}

export function normalizedLotStatus(value?: string): LotStatusFilter | undefined {
  const normalized = value?.trim() ?? "";

  if (!normalized) {
    return undefined;
  }

  if (!isLotStatusFilter(normalized)) {
    throw new Error("EXPORT_FILTER_STATUS_INVALID");
  }

  return normalized;
}

function koreaCreatedAtRange(filters: { from?: string; to?: string }) {
  const from = filters.from?.trim() ? parseKoreaDateStart(filters.from, "from") : undefined;
  const to = filters.to?.trim() ? parseKoreaDateStart(filters.to, "to") : undefined;

  if (from && to && from.getTime() > to.getTime()) {
    throw new Error("EXPORT_FILTER_DATE_RANGE_INVALID");
  }

  if (!from && !to) return undefined;

  return {
    ...(from ? { gte: from } : {}),
    ...(to ? { lt: new Date(to.getTime() + DAY_MS) } : {})
  };
}

export function normalizedWarehouse(value?: string): WarehouseKind | undefined {
  const normalized = value?.trim() ?? "";

  if (!normalized) {
    return undefined;
  }

  if (!/^[A-Z][A-Z0-9_]{1,29}$/.test(normalized)) {
    throw new Error("EXPORT_FILTER_WAREHOUSE_INVALID");
  }

  return normalized;
}

function lotStatusCandidateWhere(
  status: LotStatusKind,
  now: Date
): Prisma.WarehouseStockWhereInput {
  const today = dateOnlyUtc(koreaDateKey(now));
  const afterExpiring = addDateOnlyDays(koreaDateKey(now), 31);

  if (status === "EXPIRED") {
    return {
      quantity: { not: 0 },
      reagentLot: { is: { expirationDate: { lt: today } } }
    };
  }

  if (status === "OUT_OF_STOCK") {
    return { quantity: 0 };
  }

  if (status === "EXPIRING") {
    return {
      quantity: { not: 0 },
      reagentLot: { is: { expirationDate: { gte: today, lt: afterExpiring } } }
    };
  }

  return {
    quantity: { not: 0 },
    reagentLot: { is: { expirationDate: { gte: afterExpiring } } }
  };
}

export function buildWarehouseStockWhere(
  filters: LotQueryFilters = {},
  now = new Date()
): Prisma.WarehouseStockWhereInput {
  const q = normalizedQuery(filters.q);
  const status = normalizedLotStatus(filters.status);
  const warehouse = normalizedWarehouse(filters.warehouse);
  const receivedDate = inclusiveDateRange({ from: filters.receivedFrom, to: filters.receivedTo });
  const expirationDate = inclusiveDateRange({ from: filters.expirationFrom, to: filters.expirationTo });
  const conditions: Prisma.WarehouseStockWhereInput[] = [
    { reagentLot: { is: { isActive: true } } }
  ];

  if (!status) {
    conditions.push({ quantity: { gt: 0 } });
  }

  if (q) {
    conditions.push(buildTableSearchWhere<Prisma.WarehouseStockWhereInput>(q, filters.searchBy, lotSearchColumns));
  }

  if (status && status !== "ALL") {
    conditions.push(lotStatusCandidateWhere(status, now));
  }

  if (warehouse) {
    conditions.push({ warehouse });
  }

  if (receivedDate) {
    conditions.push({ reagentLot: { is: { receivedDate } } });
  }

  if (expirationDate) {
    conditions.push({ reagentLot: { is: { expirationDate } } });
  }

  if (conditions.length === 0) return {};
  if (conditions.length === 1) return conditions[0];
  return { AND: conditions };
}

/** @deprecated Prefer the model-specific name for new call sites. */
export const buildLotWhere = buildWarehouseStockWhere;

export function buildMovementWhere(
  filters: MovementQueryFilters = {}
): Prisma.StockMovementWhereInput {
  const q = normalizedQuery(filters.q);
  const type = normalizedMovementType(filters.type);
  const warehouse = normalizedWarehouse(filters.warehouse);
  const createdAt = koreaCreatedAtRange(filters);

  return {
    ...buildTableSearchWhere<Prisma.StockMovementWhereInput>(q, filters.searchBy, movementSearchColumns),
    ...(type ? { type } : {}),
    ...(warehouse
      ? {
          AND: [{
            OR: [
              { warehouse },
              { destinationWarehouse: warehouse }
            ]
          }]
        }
      : {}),
    ...(createdAt ? { createdAt } : {})
  };
}

export function buildOrderWhere(
  filters: OrderQueryFilters = {}
): Prisma.OrderWhereInput {
  const q = normalizedQuery(filters.q);
  const createdAt = koreaCreatedAtRange(filters);
  const status = normalizedOrderStatus(filters.status);

  return {
    ...buildTableSearchWhere<Prisma.OrderWhereInput>(q, filters.searchBy, orderSearchColumns),
    ...(createdAt ? { createdAt } : {}),
    ...(status ? { status } : {})
  };
}
