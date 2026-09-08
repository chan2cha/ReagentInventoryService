import { prisma } from "@/lib/prisma";
import { handleDataSourceError } from "@/lib/data-source";
import { addDateOnlyDays, dateOnlyUtc, inclusiveDateRange, koreaDateKey } from "@/lib/date";
import { allergens, findAllergen, findClient, formatDate, orderItemSummary, orders } from "../reagent-data";
import { type OrderOriginLabel, type OrderStatus, type ShipmentFulfillmentLabel } from "../reagent-data";
import { PAGE_SIZE,pageMeta,paginateRows,type PageMeta } from "@/lib/pagination";
import { pendingShipmentOrderWhere } from "@/domain/pending-shipment";
import type { ItemQuantity } from "../item-quantity-summary";
import type { Prisma } from "@prisma/client";
import {
  buildTableSearchWhere,
  matchesTableSearchColumn,
  tableSearchColumnOptions,
  type TableSearchColumnDefinition
} from "@/lib/table-search-filter";

const shipmentOrderSearchColumns = [
  { label: "주문번호", value: "orderNo", where: (q: string) => ({ orderNo: { contains: q, mode: "insensitive" as const } }) },
  { label: "거래처", value: "clientName", where: (q: string) => ({ client: { is: { name: { contains: q, mode: "insensitive" as const } } } }) },
  { label: "거래처 담당자", value: "clientManager", where: (q: string) => ({ client: { is: { managerName: { contains: q, mode: "insensitive" as const } } } }) },
  { label: "처리자", value: "processor", where: (q: string) => ({ creator: { is: { name: { contains: q, mode: "insensitive" as const } } } }) },
  { label: "시약명", value: "allergenName", where: (q: string) => ({ items: { some: { allergen: { is: { name: { contains: q, mode: "insensitive" as const } } } } } }) },
  { label: "시약 코드", value: "allergenCode", where: (q: string) => ({ items: { some: { allergen: { is: { code: { contains: q, mode: "insensitive" as const } } } } } }) }
] satisfies readonly TableSearchColumnDefinition<Prisma.OrderWhereInput>[];

export const shipmentOrderSearchColumnOptions = tableSearchColumnOptions(shipmentOrderSearchColumns);

const shipmentHistorySearchColumns = [
  { label: "주문번호", value: "orderNo", where: (q: string) => ({ order: { is: { orderNo: { contains: q, mode: "insensitive" as const } } } }) },
  { label: "거래처", value: "clientName", where: (q: string) => ({ order: { is: { client: { is: { name: { contains: q, mode: "insensitive" as const } } } } } }) },
  { label: "처리자", value: "processor", where: (q: string) => ({ shipper: { is: { name: { contains: q, mode: "insensitive" as const } } } }) },
  { label: "시약명", value: "allergenName", where: (q: string) => ({ items: { some: { reagentLot: { is: { allergen: { is: { name: { contains: q, mode: "insensitive" as const } } } } } } } }) },
  { label: "시약 코드", value: "allergenCode", where: (q: string) => ({ items: { some: { reagentLot: { is: { allergen: { is: { code: { contains: q, mode: "insensitive" as const } } } } } } } }) },
  { label: "출고 메모", value: "memo", where: (q: string) => ({ memo: { contains: q, mode: "insensitive" as const } }) }
] satisfies readonly TableSearchColumnDefinition<Prisma.ShipmentWhereInput>[];

export const shipmentHistorySearchColumnOptions = tableSearchColumnOptions(shipmentHistorySearchColumns);

export type ShipmentOrderRow = {
  id: string;
  orderNo: string;
  clientName: string;
  clientManager: string;
  processorName: string;
  orderDate: string;
  items: string;
  itemDetails: ItemQuantity[];
  origin: OrderOriginLabel;
  status: OrderStatus;
  source: "database" | "sample";
  allocationItems?: ShipmentAllocationItemRow[];
};

export type ShipmentOrderOrigin = "MANUAL" | "SHORTAGE_REORDER";

export type ShipmentAllocationItemRow = {
  id: string;
  code: string;
  name: string;
  quantity: number;
  availableQuantity: number;
  lots: Array<{
    id: string;
    lotId: string;
    lotNo: string;
    warehouse: string;
    warehouseName: string;
    receivedDate: string;
    expirationDate: string;
    currentQuantity: number;
    recommendedQuantity: number;
  }>;
};

export type ShipmentHistoryRow = {
  id: string;
  orderId: string;
  orderNo: string;
  clientName: string;
  processorName: string;
  shippedAt: string;
  itemSummary: string;
  itemDetails: ItemQuantity[];
  memo: string;
  editableMemo: string;
  orderImage: { fileName: string; byteSize: number } | null;
  status: ShipmentFulfillmentLabel;
  canEdit: boolean;
  canCancel: boolean;
  cancellationBlockedReason?: string;
  source: "database" | "sample";
};

function mapOrderStatus(status: "RECEIVED" | "READY_TO_SHIP" | "SHIPPED" | "CANCELLED"): OrderStatus {
  const map = {
    RECEIVED: "접수",
    READY_TO_SHIP: "준비중",
    SHIPPED: "출고완료",
    CANCELLED: "취소"
  } satisfies Record<typeof status, OrderStatus>;

  return map[status];
}

function mapOrderOrigin(origin: "MANUAL" | "SHORTAGE_REORDER"): OrderOriginLabel {
  return origin === "SHORTAGE_REORDER" ? "출고예정" : "신규주문";
}

function mapShipmentFulfillmentStatus(
  status: "SHIPPED" | "CANCELLED",
  fulfillmentStatus: "NORMAL" | "PARTIAL"
): ShipmentFulfillmentLabel {
  if (status === "CANCELLED") return "취소";
  return fulfillmentStatus === "PARTIAL" ? "부분 출고" : "정상 출고";
}

function sampleShipmentOrders(q = "", searchBy = "ALL", from = "", to = ""): ShipmentOrderRow[] {
  return orders
    .filter((order) => order.status === "접수" || order.status === "준비중")
    .map<ShipmentOrderRow>((order) => {
      const client = findClient(order.clientId);

      return {
        id: String(order.id),
        orderNo: order.orderNo,
        clientName: client?.name ?? "-",
        clientManager: client?.manager ?? "-",
        processorName: "-",
        orderDate: order.orderDate,
        items: orderItemSummary(order),
        itemDetails: order.items.map((item) => ({ code: findAllergen(item.allergenId)?.code ?? "-", quantity: item.quantity })),
        origin: "신규주문",
        status: order.status,
        source: "sample"
      };
    }).filter((order) => {
      if (from && order.orderDate < from) return false;
      if (to && order.orderDate > to) return false;
      return matchesTableSearchColumn(q, searchBy, {
      orderNo: order.orderNo,
      clientName: order.clientName,
      clientManager: order.clientManager,
      processor: order.processorName,
      allergenName: order.itemDetails.map((item) => {
        const allergen = allergens.find((candidate) => candidate.code === item.code);
        return allergen?.name ?? "";
      }).join(" "),
        allergenCode: order.items
      });
    });
}

export async function getShipmentPageData(
  orderPage: number,
  historyPage: number,
  orderQ = "",
  orderSearchBy = "ALL",
  historyQ = "",
  historySearchBy = "ALL",
  orderOrigin: ShipmentOrderOrigin = "SHORTAGE_REORDER",
  dates: { orderFrom?: string; orderTo?: string; historyFrom?: string; historyTo?: string } = {}
): Promise<{
  orders: ShipmentOrderRow[];
  shipmentHistory: ShipmentHistoryRow[];
  orderMeta:PageMeta; historyMeta:PageMeta;
}> {
  try {
    const todayKey = koreaDateKey();
    const today = dateOnlyUtc(todayKey);
    const tomorrow = addDateOnlyDays(todayKey, 1);
    const orderCreatedAt = inclusiveDateRange({ from: dates.orderFrom, to: dates.orderTo }, "Asia/Seoul");
    const historyShippedAt = inclusiveDateRange({ from: dates.historyFrom, to: dates.historyTo }, "Asia/Seoul");
    const orderWhere = {
      ...pendingShipmentOrderWhere(),
      origin: orderOrigin,
      ...(orderCreatedAt ? { createdAt: orderCreatedAt } : {}),
      ...buildTableSearchWhere<Prisma.OrderWhereInput>(orderQ, orderSearchBy, shipmentOrderSearchColumns)
    };
    const historyWhere = {
      purpose: "ORDER" as const,
      ...(historyShippedAt ? { shippedAt: historyShippedAt } : {}),
      ...buildTableSearchWhere<Prisma.ShipmentWhereInput>(historyQ, historySearchBy, shipmentHistorySearchColumns)
    };
    const [orderTotal,historyTotal]=await Promise.all([prisma.order.count({where:orderWhere}),prisma.shipment.count({where:historyWhere})]);
    const orderMeta=pageMeta(orderPage,orderTotal); const historyMeta=pageMeta(historyPage,historyTotal);
    const warehouses = await prisma.warehouse.findMany({
      select: { code: true, name: true, isActive: true },
      orderBy: { name: "asc" }
    });
    const activeWarehouseCodes = warehouses
      .filter((warehouse) => warehouse.isActive)
      .map((warehouse) => warehouse.code);
    const warehouseNames = new Map(
      warehouses.map((warehouse) => [warehouse.code, warehouse.name])
    );
    const [dbOrders, dbShipments] = await Promise.all([
      prisma.order.findMany({
        where: orderWhere,
        include: {
          client: true,
          creator: {
            select: {
              name: true
            }
          },
          items: {
            include: {
              allergen: true
            }
          }
        },
        orderBy: {
          createdAt: "asc"
        },skip:orderMeta.skip,take:PAGE_SIZE
      }),
      prisma.shipment.findMany({
        where: historyWhere,
        include: {
          order: {
            include: {
              client: true,
              image: {
                select: { fileName: true, byteSize: true }
              }
            }
          },
          items: {
            include: {
              reagentLot: {
                include: {
                  allergen: true
                }
              }
            }
          },
          shortageReorder: {
            select: {
              status: true
            }
          },
          shipper: {
            select: {
              name: true
            }
          }
        },
        orderBy: {
          shippedAt: "desc"
        },
        skip:historyMeta.skip,take:PAGE_SIZE
      })
    ]);
    const allocationAllergenIds = [...new Set(dbOrders.flatMap((order) => order.items.map((item) => item.allergenId)))];
    const allocationStocks = allocationAllergenIds.length === 0 || activeWarehouseCodes.length === 0 ? [] : await prisma.warehouseStock.findMany({
      where: {
        warehouse: { in: activeWarehouseCodes },
        quantity: { gt: 0 },
        reagentLot: { is: {
          allergenId: { in: allocationAllergenIds },
          expirationDate: { gte: today },
          receivedDate: { lt: tomorrow },
          isActive: true
        } }
      },
      include: { reagentLot: true },
      orderBy: [
        { reagentLot: { expirationDate: "asc" } },
        { reagentLot: { lotNo: "asc" } },
        { warehouse: "asc" }
      ]
    });

    return {
      orderMeta,historyMeta,
      orders: dbOrders.map((order) => ({
        id: order.id,
        orderNo: order.orderNo,
        clientName: order.client.name,
        clientManager: order.client.managerName ?? "-",
        processorName: order.creator.name,
        orderDate: koreaDateKey(order.createdAt),
        items: order.items.map((item) => `${item.allergen.code} ${item.quantity}`).join(", "),
        itemDetails: order.items.map((item) => ({ code: item.allergen.code, quantity: item.quantity })),
        origin: mapOrderOrigin(order.origin),
        status: mapOrderStatus(order.status),
        source: "database",
        allocationItems: order.items.map((item) => {
          let remaining = item.quantity;
          const lotsForItem = allocationStocks.filter((stock) => stock.reagentLot.allergenId === item.allergenId).map((stock) => {
            const recommendedQuantity = Math.min(remaining, stock.quantity);
            remaining -= recommendedQuantity;
            return {
              id: `${stock.reagentLotId}:${stock.warehouse}`,
              lotId: stock.reagentLotId,
              lotNo: stock.reagentLot.lotNo,
              warehouse: stock.warehouse,
              warehouseName: warehouseNames.get(stock.warehouse) ?? stock.warehouse,
              receivedDate: stock.reagentLot.receivedDate.toISOString().slice(0, 10),
              expirationDate: stock.reagentLot.expirationDate.toISOString().slice(0, 10),
              currentQuantity: stock.quantity,
              recommendedQuantity
            };
          });
          return { id: item.id, code: item.allergen.code, name: item.allergen.name, quantity: item.quantity, availableQuantity: lotsForItem.reduce((sum, lot) => sum + lot.currentQuantity, 0), lots: lotsForItem };
        })
      })),
      shipmentHistory: dbShipments.map((shipment) => ({
        id: shipment.id,
        orderId: shipment.orderId,
        orderNo: shipment.order.orderNo,
        clientName: shipment.order.client.name,
        processorName: shipment.shipper.name,
        shippedAt: koreaDateKey(shipment.shippedAt),
        itemSummary: shipment.items
          .map((item) => `${item.reagentLot.allergen.code} · ${item.reagentLot.lotNo} · ${warehouseNames.get(item.warehouse) ?? item.warehouse} ${item.quantity}`)
          .join(", "),
        itemDetails: shipment.items.map((item) => ({
          code: `${item.reagentLot.allergen.code} · ${item.reagentLot.lotNo} · ${warehouseNames.get(item.warehouse) ?? item.warehouse}`,
          quantity: item.quantity
        })),
        memo: shipment.memo ?? "-",
        editableMemo: shipment.memo ?? "",
        orderImage: shipment.order.image,
        status: mapShipmentFulfillmentStatus(shipment.status, shipment.fulfillmentStatus),
        canEdit: shipment.status === "SHIPPED",
        canCancel: shipment.status === "SHIPPED" && shipment.shortageReorder?.status !== "SHIPPED",
        cancellationBlockedReason: shipment.status === "SHIPPED" && shipment.shortageReorder?.status === "SHIPPED"
          ? "부족분 출고 취소 후 가능"
          : undefined,
        source: "database"
      }))
    };
  } catch (error) {
    return handleDataSourceError("shipments", error, () => { const orderData=paginateRows(sampleShipmentOrders(orderQ, orderSearchBy, dates.orderFrom, dates.orderTo).filter(() => orderOrigin === "MANUAL"),orderPage); const historyData=paginateRows<ShipmentHistoryRow>([],historyPage); return ({
      orders: orderData.rows, orderMeta:orderData,
      shipmentHistory: historyData.rows, historyMeta:historyData
    });});
  }
}

export function shipmentSourceLabel(rows: Array<{ source: "database" | "sample" }>) {
  const source = rows[0]?.source ?? "database";

  if (source === "database") {
    return "최신 정보";
  }

  return "예시 정보";
}

export { formatDate };
