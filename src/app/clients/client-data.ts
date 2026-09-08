import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { handleDataSourceError } from "@/lib/data-source";
import { clients } from "../reagent-data";
import { PAGE_SIZE,pageMeta,paginateRows,type PaginatedResult } from "@/lib/pagination";
import {
  buildTableSearchWhere,
  matchesTableSearchColumn,
  tableSearchColumnOptions,
  type TableSearchColumnDefinition
} from "@/lib/table-search-filter";

const clientSearchColumns = [
  { label: "거래처명", value: "name", where: (q: string) => ({ name: { contains: q, mode: "insensitive" as const } }) },
  { label: "지역", value: "region", where: (q: string) => ({ region: { contains: q, mode: "insensitive" as const } }) },
  { label: "담당자", value: "managerName", where: (q: string) => ({ managerName: { contains: q, mode: "insensitive" as const } }) },
  { label: "납품과", value: "deliveryDepartment", where: (q: string) => ({ deliveryDepartment: { contains: q, mode: "insensitive" as const } }) },
  { label: "메모", value: "memo", where: (q: string) => ({ memo: { contains: q, mode: "insensitive" as const } }) }
] satisfies readonly TableSearchColumnDefinition<Prisma.ClientWhereInput>[];

export const clientSearchColumnOptions = tableSearchColumnOptions(clientSearchColumns);

export type ClientRow = {
  id: string;
  name: string;
  region: string;
  manager: string;
  deliveryDepartment: string;
  memo: string;
  active: boolean;
  orderCount: number;
  source: "database" | "sample";
};

function sampleClientRows(): ClientRow[] {
  return clients.map((client) => ({
    id: String(client.id),
    name: client.name,
    region: client.region,
    manager: client.manager,
    deliveryDepartment: client.deliveryDepartment,
    memo: "",
    active: true,
    orderCount: 0,
    source: "sample"
  }));
}

export async function getClientRows(page:number, q = "", searchBy = "ALL"): Promise<PaginatedResult<ClientRow>> {
  try {
    const where = buildTableSearchWhere<Prisma.ClientWhereInput>(q, searchBy, clientSearchColumns);
    const requestedSkip = (Math.max(1, page) - 1) * PAGE_SIZE;
    const clientQuery = {
      where,
      include: {
        _count: {
          select: {
            orders: true
          }
        }
      },
      orderBy: {
        name: "asc"
      },skip:requestedSkip,take:PAGE_SIZE
    } satisfies Prisma.ClientFindManyArgs;
    const [total, initialClients] = await Promise.all([
      prisma.client.count({ where }),
      prisma.client.findMany(clientQuery)
    ]);
    const meta=pageMeta(page,total);
    const dbClients = meta.skip === requestedSkip
      ? initialClients
      : await prisma.client.findMany({ ...clientQuery, skip: meta.skip });

    return {...meta,rows:dbClients.map((client) => ({
      id: client.id,
      name: client.name,
      region: client.region ?? "-",
      manager: client.managerName ?? "-",
      deliveryDepartment: client.deliveryDepartment ?? "-",
      memo: client.memo ?? "",
      active: client.isActive,
      orderCount: client._count.orders,
      source: "database"
    }))};
  } catch (error) {
    return handleDataSourceError("clients", error,()=>paginateRows(sampleClientRows().filter((row) =>
      matchesTableSearchColumn(q, searchBy, {
        name: row.name,
        region: row.region,
        managerName: row.manager,
        deliveryDepartment: row.deliveryDepartment,
        memo: row.memo
      })
    ),page));
  }
}

export function clientSourceLabel(rows: ClientRow[]) {
  const source = rows[0]?.source ?? "database";

  if (source === "database") {
    return "최신 정보";
  }

  return "예시 정보";
}
