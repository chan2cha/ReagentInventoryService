import { AppShell, Panel, StatusBadge, Table } from "../reagent-ui";
import { formatDate, getShipmentPageData, shipmentHistorySearchColumnOptions, shipmentHistoryStatusSearchOptions, shipmentOrderSearchColumnOptions, shipmentOrderStatusSearchOptions, shipmentSourceLabel } from "./shipment-data";
import { requireUser } from "@/lib/auth";
import { can } from "@/lib/access";
import { parsePage } from "@/lib/pagination"; import { Pagination } from "../pagination";
import { TableSearch } from "../table-search";
import { FlashMessage } from "../flash-message";
import { getFlashMessage } from "@/lib/flash-message";
import { OperationGuide, guideIcons } from "../operation-guide";
import { ShipmentAllocationDialog } from "./shipment-allocation-dialog";
import { ItemQuantitySummary } from "../item-quantity-summary";
import { ProgressLink } from "../progress-link";
import type { ShipmentOrderOrigin } from "./shipment-data";
import { ShipmentManagementDialog } from "./shipment-management-dialog";
import { normalizeTableSearchColumn } from "@/lib/table-search-filter";
import { inclusiveDateRangeError, koreaDateKey } from "@/lib/date";

export const dynamic = "force-dynamic";

export default async function ShipmentsPage({
  searchParams
}: {
  searchParams?: Promise<{ ordersPage?: string; historyPage?: string; ordersQ?: string; ordersSearchBy?: string; orderFrom?: string; orderTo?: string; historyQ?: string; historySearchBy?: string; historyFrom?: string; historyTo?: string; ordersOrigin?: string }>;
}) {
  const params=await searchParams;
  const ordersSearchBy = normalizeTableSearchColumn(params?.ordersSearchBy, shipmentOrderSearchColumnOptions);
  const historySearchBy = normalizeTableSearchColumn(params?.historySearchBy, shipmentHistorySearchColumnOptions);
  const orderDateError = inclusiveDateRangeError(params?.orderFrom, params?.orderTo);
  const historyDateError = inclusiveDateRangeError(params?.historyFrom, params?.historyTo);
  const dateError = orderDateError ? `주문일: ${orderDateError}` : historyDateError ? `출고일: ${historyDateError}` : "";
  const dates = {
    ...(!orderDateError ? {
      orderFrom: params?.orderFrom?.trim(),
      orderTo: params?.orderTo?.trim()
    } : {}),
    ...(!historyDateError ? {
      historyFrom: params?.historyFrom?.trim(),
      historyTo: params?.historyTo?.trim()
    } : {})
  };
  const ordersOrigin: ShipmentOrderOrigin = params?.ordersOrigin === "SHORTAGE_REORDER" ? "SHORTAGE_REORDER" : "MANUAL";
  const orderTabHref = (origin: ShipmentOrderOrigin) => {
    const query = new URLSearchParams({ ordersOrigin: origin });

    if (params?.ordersQ) query.set("ordersQ", params.ordersQ);
    if (params?.ordersSearchBy) query.set("ordersSearchBy", ordersSearchBy);
    if (dates.orderFrom) query.set("orderFrom", dates.orderFrom);
    if (dates.orderTo) query.set("orderTo", dates.orderTo);
    if (params?.historyPage) query.set("historyPage", params.historyPage);
    if (params?.historyQ) query.set("historyQ", params.historyQ);
    if (params?.historySearchBy) query.set("historySearchBy", historySearchBy);
    if (dates.historyFrom) query.set("historyFrom", dates.historyFrom);
    if (dates.historyTo) query.set("historyTo", dates.historyTo);

    return `/shipments?${query}` as never;
  };
  const [user, data, flash] = await Promise.all([requireUser(), getShipmentPageData(parsePage(params?.ordersPage),parsePage(params?.historyPage),params?.ordersQ?.trim(),ordersSearchBy,params?.historyQ?.trim(),historySearchBy,ordersOrigin,dates), getFlashMessage()]);
  const { orders, shipmentHistory } = data;
  const canWrite = can(user.role, "SHIPMENT_WRITE");
  const today = koreaDateKey();

  return (
    <AppShell
      active="/shipments"
      title="출고 처리"
      description="출고 대기 주문을 확인하고 유통기한이 빠른 재고부터 배정합니다."
    >
      <FlashMessage value={flash} />
      {dateError ? <div className="page-alert" role="alert">{dateError}</div> : null}

      <Panel title="출고·복구 안내" note="처리 전 확인 사항">
        <OperationGuide items={[
          { title: "재고 배정 기준", description: "활성 창고의 제조번호별 재고를 표시하고 유통기한이 빠른 순서로 기본 배정합니다.", icon: guideIcons.Clock3 },
          { title: "출고 삭제 결과", description: "삭제 시 재고와 주문을 복구합니다. 단, 부족분 재주문이 출고된 경우에는 해당 출고를 먼저 삭제해야 합니다.", icon: guideIcons.PackageCheck, tone: "success" },
          { title: "이력 기록", description: "복구 내역은 입출고 이력에 되돌림 기록으로 남습니다.", icon: guideIcons.ShieldCheck }
        ]} />
      </Panel>

      <div className="dashboard-grid shipment-page-grid">
        <Panel title="출고 대기 주문" note={shipmentSourceLabel(orders)}>
          <nav aria-label="출고 대기 주문 구분" className="shipment-order-tabs">
            <ProgressLink aria-current={ordersOrigin === "MANUAL" ? "page" : undefined} href={orderTabHref("MANUAL")}>신규주문</ProgressLink>
            <ProgressLink aria-current={ordersOrigin === "SHORTAGE_REORDER" ? "page" : undefined} href={orderTabHref("SHORTAGE_REORDER")}>출고예정</ProgressLink>
          </nav>
          <TableSearch columnName="ordersSearchBy" columns={shipmentOrderSearchColumnOptions} columnValue={ordersSearchBy} queryOptions={{ status: shipmentOrderStatusSearchOptions }} filters={[
            { kind: "date", group: "주문일", label: "시작일", max: params?.orderTo, name: "orderFrom", value: params?.orderFrom },
            { kind: "date", group: "주문일", label: "종료일", min: params?.orderFrom, name: "orderTo", value: params?.orderTo }
          ]} pathname="/shipments" paramName="ordersQ" placeholder="검색어 입력" preserve={{ ordersOrigin, historyPage: params?.historyPage, historyQ: params?.historyQ, historySearchBy, historyFrom: dates.historyFrom, historyTo: dates.historyTo }} value={params?.ordersQ} />
          <Table>
            <thead>
              <tr>
                <th>주문번호</th>
                <th>거래처</th>
                <th>주문일</th>
                <th>처리자</th>
                <th>품목</th>
                <th>주문 메모</th>
                <th>등록 구분</th>
                <th>상태</th>
                {canWrite ? <th>처리</th> : null}
              </tr>
            </thead>
            <tbody>
              {orders.map((order) => (
                <tr key={order.id}>
                  <td>{order.orderNo}</td>
                  <td>
                    <span className="stacked">
                      <strong>{order.clientName}</strong>
                      <small>{order.clientManager}</small>
                    </span>
                  </td>
                  <td>{formatDate(order.orderDate)}</td>
                  <td>{order.processorName}</td>
                  <td><ItemQuantitySummary items={order.itemDetails} /></td>
                  <td className="shipment-order-memo">{order.memo}</td>
                  <td><StatusBadge status={order.origin} /></td>
                  <td><StatusBadge status={order.status} /></td>
                  {canWrite ? <td><ShipmentAllocationDialog order={order} today={today} /></td> : null}
                </tr>
              ))}
              {orders.length === 0 ? (
                <tr>
                  <td colSpan={canWrite ? 9 : 8}>출고 대기 주문이 없습니다.</td>
                </tr>
              ) : null}
            </tbody>
          </Table>
          <Pagination page={data.orderMeta.page} paramName="ordersPage" pathname="/shipments" preserve={{ordersOrigin,ordersQ:params?.ordersQ,ordersSearchBy,orderFrom:dates.orderFrom,orderTo:dates.orderTo,historyPage:params?.historyPage,historyQ:params?.historyQ,historySearchBy,historyFrom:dates.historyFrom,historyTo:dates.historyTo}} total={data.orderMeta.total} totalPages={data.orderMeta.totalPages} />
        </Panel>
      </div>

      <div className="dashboard-grid shipment-page-grid lower">
        <Panel title="최근 출고 내역" note={shipmentSourceLabel(shipmentHistory)}>
          <TableSearch columnName="historySearchBy" columns={shipmentHistorySearchColumnOptions} columnValue={historySearchBy} queryOptions={{ status: shipmentHistoryStatusSearchOptions }} filters={[
            { kind: "date", group: "실제 출고일", label: "시작일", max: params?.historyTo, name: "historyFrom", value: params?.historyFrom },
            { kind: "date", group: "실제 출고일", label: "종료일", min: params?.historyFrom, name: "historyTo", value: params?.historyTo }
          ]} pathname="/shipments" paramName="historyQ" placeholder="검색어 입력" preserve={{ ordersOrigin, ordersPage: params?.ordersPage, ordersQ: params?.ordersQ, ordersSearchBy, orderFrom: dates.orderFrom, orderTo: dates.orderTo }} value={params?.historyQ} />
          <Table>
            <thead>
              <tr>
                <th>주문번호</th>
                <th>거래처</th>
                <th>실제 출고일</th>
                <th>전산 등록일시</th>
                <th>처리자</th>
                <th>품목</th>
                <th>출고 메모</th>
                <th>상태</th>
                {canWrite ? <th>처리</th> : null}
              </tr>
            </thead>
            <tbody>
              {shipmentHistory.map((shipment) => (
                <tr key={shipment.id}>
                  <td>{shipment.orderNo}</td>
                  <td>{shipment.clientName}</td>
                  <td>{formatDate(shipment.shipmentDate)}</td>
                  <td>{shipment.registeredAt}</td>
                  <td>{shipment.processorName}</td>
                  <td>
                    <ItemQuantitySummary
                      dialogSubtitle={shipment.orderNo}
                      items={shipment.itemDetails}
                      summarizeAt={3}
                    />
                  </td>
                  <td>{shipment.memo}</td>
                  <td><StatusBadge status={shipment.status} /></td>
                  {canWrite ? <td>{shipment.canEdit && shipment.source === "database" ? (
                    <ShipmentManagementDialog shipment={shipment} today={today} />
                  ) : null}</td> : null}
                </tr>
              ))}
              {shipmentHistory.length === 0 ? (
                <tr>
                  <td colSpan={canWrite ? 9 : 8}>최근 출고 내역이 없습니다.</td>
                </tr>
              ) : null}
            </tbody>
          </Table>
          <Pagination page={data.historyMeta.page} paramName="historyPage" pathname="/shipments" preserve={{ordersOrigin,ordersPage:params?.ordersPage,ordersQ:params?.ordersQ,ordersSearchBy,orderFrom:dates.orderFrom,orderTo:dates.orderTo,historyQ:params?.historyQ,historySearchBy,historyFrom:dates.historyFrom,historyTo:dates.historyTo}} total={data.historyMeta.total} totalPages={data.historyMeta.totalPages} />
        </Panel>
      </div>
    </AppShell>
  );
}
