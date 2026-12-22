import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { addDateOnlyDays, daysUntilDateOnly, formatKoreaDateTime, inclusiveDateRange, koreaDateKey } from "@/lib/date";
import { PAGE_SIZE, pageMeta } from "@/lib/pagination";
import { buildTableSearchWhere, tableSearchColumnOptions, type TableSearchColumnDefinition } from "@/lib/table-search-filter";
import { getReplacementPolicy, remainingExpiryQuantity, replacementCandidateWhere } from "@/services/replacement-service";
import { shipmentAllocationKey, shipmentItemsSnapshot } from "@/domain/shipment-correction";
import { shipmentMemoText } from "@/domain/shipment-memo";
import type { ShipmentCorrectionData } from "../shipments/shipment-data";

const text = (q: string) => ({ contains: q, mode: "insensitive" as const });
const candidateColumns = [
  { label: "거래처", value: "client", where: (q: string) => ({ shipment: { order: { client: { name: text(q) } } } }) },
  { label: "주문번호", value: "order", where: (q: string) => ({ shipment: { order: { orderNo: text(q) } } }) },
  { label: "시약", value: "product", where: (q: string) => ({ reagentLot: { allergen: { OR: [{ code: text(q) }, { name: text(q) }] } } }) },
  { label: "제조번호", value: "lot", where: (q: string) => ({ reagentLot: { lotNo: text(q) } }) },
  { label: "처리자", value: "processor", where: (q: string) => ({ shipment: { shipper: { name: text(q) } } }) }
] satisfies readonly TableSearchColumnDefinition<Prisma.ShipmentItemWhereInput>[];

export const candidateSearchColumns = tableSearchColumnOptions(candidateColumns);
export const replacementStatusOptions = [
  { label: "전체 상태", value: "" },
  { label: "교환 출고 대기", value: "CONFIRMED" },
  { label: "교환 완료", value: "COMPLETED" },
  { label: "교환 제외", value: "EXCLUDED" },
  { label: "교환 취소", value: "CANCELLED" }
] as const;
export const replacementOriginOptions = [{ label: "전체 구분", value: "" }, { label: "유통기한", value: "EXPIRY" }, { label: "제품 하자", value: "PRODUCT_DEFECT" }] as const;
const historyColumns = [
  ...candidateColumns.filter((column) => column.value !== "processor").map((column) => ({ label: column.label, value: column.value, where: (q: string): Prisma.ReplacementWhereInput => ({ originalShipmentItem: column.where(q) }) })),
  { label: "처리자", value: "processor", where: (q: string) => ({ OR: [{ creator: { name: text(q) } }, { completer: { name: text(q) } }] }) },
  { label: "교환번호", value: "number", where: (q: string) => ({ replacementNo: text(q) }) },
  { label: "교환 제조번호", value: "replacementLot", where: (q: string) => ({ replacementShipment: { items: { some: { reagentLot: { lotNo: text(q) } } } } }) },
  { label: "상태", value: "status", where: (q: string) => ({ status: { in: replacementStatusOptions.filter((option) => option.value && (option.label.includes(q) || option.value === q)).map((option) => option.value).filter((status) => status !== "") } }) }
] satisfies readonly TableSearchColumnDefinition<Prisma.ReplacementWhereInput>[];
export const historySearchColumns = tableSearchColumnOptions(historyColumns);

const includeCandidate = {
  shipment: { include: { order: { include: { client: true } }, shipper: { select: { name: true } } } },
  reagentLot: { include: { allergen: true } },
  replacements: { where: { status: "EXCLUDED", origin: "EXPIRY", legacyFullExclusion: true }, select: { status: true, origin: true, legacyFullExclusion: true } }
} satisfies Prisma.ShipmentItemInclude;

type Candidate = Prisma.ShipmentItemGetPayload<{ include: typeof includeCandidate }>;
const dateKey = (date: Date | null | undefined) => date?.toISOString().slice(0, 10) ?? "";
function mapCandidate(item: Candidate, expiry = false) {
  return {
    id: item.id, clientName: item.shipment.order.client.name, orderNo: item.shipment.order.orderNo,
    allergenId: item.allergenId, allergenCode: item.reagentLot.allergen.code, allergenName: item.reagentLot.allergen.name,
    lotNo: item.reagentLot.lotNo, expirationDate: dateKey(item.reagentLot.expirationDate),
    shipmentDate: dateKey(item.shipment.shipmentDate), daysRemaining: daysUntilDateOnly(item.reagentLot.expirationDate),
    shippedQuantity: item.quantity, remainingQuantity: expiry ? remainingExpiryQuantity(item) : item.quantity - item.replacementReservedQuantity,
    originalShipmentMemo: shipmentMemoText(item.shipment.memo) ?? "-",
    processorName: item.shipment.shipper.name
  };
}
export type ReplacementFilters = {
  candidatePage?: number; candidateQ?: string; candidateSearchBy?: string; candidateFrom?: string; candidateTo?: string;
  historyPage?: number; historyQ?: string; historySearchBy?: string; historyFrom?: string; historyTo?: string; historyShipFrom?: string; historyShipTo?: string;
  historyStatus?: string; historyOrigin?: string; historyReturn?: string;
};
export async function getReplacementData(filters: ReplacementFilters = {}, includeManualCandidates = true) {
  const policy = await getReplacementPolicy(prisma);
  const threshold = addDateOnlyDays(koreaDateKey(), policy.detectionDays);
  const base = replacementCandidateWhere(prisma, threshold);
  const candidateDates = inclusiveDateRange({ from: filters.candidateFrom, to: filters.candidateTo });
  const historyDates = inclusiveDateRange({ from: filters.historyFrom, to: filters.historyTo }, "Asia/Seoul");
  const shipmentDates = inclusiveDateRange({ from: filters.historyShipFrom, to: filters.historyShipTo });
  const candidateWhere: Prisma.ShipmentItemWhereInput = { AND: [base, buildTableSearchWhere<Prisma.ShipmentItemWhereInput>(filters.candidateQ, filters.candidateSearchBy, candidateColumns), ...(candidateDates ? [{ shipment: { shipmentDate: candidateDates } }] : [])] };
  const manualWhere: Prisma.ShipmentItemWhereInput = {
    shipment: { status: "SHIPPED", purpose: "ORDER" },
    replacementReservedQuantity: { lt: prisma.shipmentItem.fields.quantity }
  };
  const status = replacementStatusOptions.find((option) => option.value === filters.historyStatus)?.value;
  const origin = replacementOriginOptions.find((option) => option.value === filters.historyOrigin)?.value;
  const returnDisposition = ["NOT_COLLECTED", "COLLECTED_PENDING_DISPOSAL", "COLLECTED_DISPOSED", "CLIENT_DISPOSED"].find((value) => value === filters.historyReturn) as Prisma.ReplacementWhereInput["returnDisposition"];
  const historyWhere: Prisma.ReplacementWhereInput = { AND: [
    ...(status ? [{ status }] : []), ...(origin ? [{ origin }] : []), ...(historyDates ? [{ createdAt: historyDates }] : []),
    ...(shipmentDates ? [{ replacementShipment: { shipmentDate: shipmentDates } }] : []), ...(returnDisposition ? [{ returnDisposition }] : []),
    buildTableSearchWhere(filters.historyQ, filters.historySearchBy, historyColumns)
  ] };
  const [candidateTotal, historyTotal, allCandidates, counts] = await Promise.all([
    prisma.shipmentItem.count({ where: candidateWhere }), prisma.replacement.count({ where: historyWhere }),
    prisma.shipmentItem.count({ where: base }),
    prisma.replacement.groupBy({ by: ["status"], _count: { _all: true } })
  ]);
  const candidateMeta = pageMeta(filters.candidatePage ?? 1, candidateTotal);
  const historyMeta = pageMeta(filters.historyPage ?? 1, historyTotal);
  const [candidates, manualCandidates, replacements, warehouses] = await Promise.all([
    prisma.shipmentItem.findMany({ where: candidateWhere, include: includeCandidate, orderBy: [{ reagentLot: { expirationDate: "asc" } }, { id: "asc" }], skip: candidateMeta.skip, take: PAGE_SIZE }),
    includeManualCandidates ? prisma.shipmentItem.findMany({
      where: manualWhere, orderBy: [{ shipment: { shippedAt: "desc" } }, { id: "asc" }],
      select: {
        id: true, quantity: true, replacementReservedQuantity: true,
        shipment: { select: { order: { select: { orderNo: true, client: { select: { name: true } } } }, shipper: { select: { name: true } } } },
        reagentLot: { select: { lotNo: true, allergen: { select: { code: true, name: true } } } }
      }
    }) : [],
    prisma.replacement.findMany({ where: historyWhere, include: {
      originalShipmentItem: { include: includeCandidate },
      replacementShipment: { include: { items: { include: { reagentLot: true } } } },
      creator: { select: { name: true } }, completer: { select: { name: true } }
    }, orderBy: [{ createdAt: "desc" }, { id: "desc" }], skip: historyMeta.skip, take: PAGE_SIZE }),
    prisma.warehouse.findMany({ where: { isActive: true }, select: { code: true, name: true } })
  ]);
  const warehouseNames = new Map(warehouses.map((warehouse) => [warehouse.code, warehouse.name]));
  const allergens = [...new Set(replacements.filter((row) => row.status === "CONFIRMED" || row.status === "COMPLETED").map((row) => row.originalShipmentItem.allergenId))];
  const stocks = allergens.length ? await prisma.warehouseStock.findMany({
    where: { warehouse: { in: [...warehouseNames.keys()] }, quantity: { gt: 0 }, reagentLot: { isActive: true, allergenId: { in: allergens } } },
    include: { reagentLot: true }, orderBy: [{ reagentLot: { expirationDate: "asc" } }, { reagentLot: { lotNo: "asc" } }, { warehouse: "asc" }]
  }) : [];
  return {
    policy: { detectionDays: policy.detectionDays, minimumShelfLifeDays: policy.minimumDeliveryShelfDays },
    candidateMeta, historyMeta,
    summary: { candidates: allCandidates, ...Object.fromEntries(counts.map((row) => [row.status, row._count._all])) } as Record<string, number>,
    candidates: candidates.map((item) => mapCandidate(item, true)), manualCandidates: manualCandidates.map((item) => ({
      id: item.id, clientName: item.shipment.order.client.name, orderNo: item.shipment.order.orderNo,
      allergenCode: item.reagentLot.allergen.code, allergenName: item.reagentLot.allergen.name,
      lotNo: item.reagentLot.lotNo, shippedQuantity: item.quantity, remainingQuantity: item.quantity - item.replacementReservedQuantity,
      processorName: item.shipment.shipper.name
    })),
    replacements: replacements.map((row) => {
      const item = mapCandidate(row.originalShipmentItem, row.origin === "EXPIRY");
      const lots = stocks.filter((stock) => stock.reagentLot.allergenId === item.allergenId).map((stock) => ({
        id: shipmentAllocationKey(stock.reagentLotId, stock.warehouse), lotId: stock.reagentLotId, lotNo: stock.reagentLot.lotNo,
        warehouse: stock.warehouse, warehouseName: warehouseNames.get(stock.warehouse) ?? stock.warehouse,
        receivedDate: dateKey(stock.reagentLot.receivedDate), expirationDate: dateKey(stock.reagentLot.expirationDate), currentQuantity: stock.quantity, recommendedQuantity: 0
      }));
      let correctionData: ShipmentCorrectionData | undefined;
      if (row.status === "COMPLETED" && row.replacementShipment?.status === "SHIPPED" && row.replacementShipment.items.length && row.originalShipmentItem.shipment.status === "SHIPPED") {
        const available = new Map(lots.map((lot) => [lot.id, { ...lot, allergenId: item.allergenId, quantity: lot.currentQuantity, selectable: true }]));
        for (const allocation of row.replacementShipment.items) {
          const key = shipmentAllocationKey(allocation.reagentLotId, allocation.warehouse);
          const stock = available.get(key) ?? {
            id: key, lotId: allocation.reagentLotId, lotNo: allocation.reagentLot.lotNo, warehouse: allocation.warehouse,
            warehouseName: warehouseNames.get(allocation.warehouse) ?? allocation.warehouse,
            receivedDate: dateKey(allocation.reagentLot.receivedDate), expirationDate: dateKey(allocation.reagentLot.expirationDate), currentQuantity: 0, recommendedQuantity: 0,
            allergenId: item.allergenId, quantity: 0, selectable: allocation.reagentLot.isActive && warehouseNames.has(allocation.warehouse)
          };
          stock.quantity += allocation.quantity;
          available.set(key, stock);
        }
        correctionData = { snapshot: shipmentItemsSnapshot(row.replacementShipment.items), orderItems: [{ id: item.id, allergenId: item.allergenId, code: item.allergenCode, name: item.allergenName, quantity: item.remainingQuantity + row.confirmedQuantity }], stocks: [...available.values()], allocations: row.replacementShipment.items.map((allocation) => ({ id: allocation.id, orderItemId: item.id, stockId: shipmentAllocationKey(allocation.reagentLotId, allocation.warehouse), quantity: allocation.quantity })) };
      }
      return {
        ...item, id: row.id, replacementNo: row.replacementNo, status: row.status, origin: row.origin, reason: row.reason,
        originalShipmentItemId: item.id, originalLotNo: item.lotNo, quantity: row.confirmedQuantity,
        disposition: row.returnDisposition, returnDate: dateKey(row.returnProcessedAt), returnNote: row.returnNote ?? "",
        exclusionReason: row.exclusionReason, cancellationReason: row.cancellationReason, createdAt: formatKoreaDateTime(row.createdAt),
        completedAt: row.completedAt ? formatKoreaDateTime(row.completedAt) : "",
        replacementDate: dateKey(row.replacementShipment?.shipmentDate), shipmentMemo: shipmentMemoText(row.replacementShipment?.memo, row.replacementNo) ?? "",
        replacementLots: row.replacementShipment?.items.map((allocation) => allocation.reagentLot.lotNo + " · " + (warehouseNames.get(allocation.warehouse) ?? allocation.warehouse) + " " + allocation.quantity + "개").join(", ") ?? "-",
        creatorName: row.creator.name, completerName: row.completer?.name ?? "-", processorName: row.completer?.name ?? row.creator.name,
        canManageDefect: row.origin === "PRODUCT_DEFECT" && row.status === "CONFIRMED" && !row.replacementShipment,
        lots, correctionData
      };
    })
  };
}
export type ReplacementHistoryRow = Awaited<ReturnType<typeof getReplacementData>>["replacements"][number];
