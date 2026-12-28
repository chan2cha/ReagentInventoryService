import { AppShell, Panel, StatusBadge, Table } from "../reagent-ui";
import { formatDate, getOrderRows, orderSourceLabel } from "./order-data";
import { getOrderFormData } from "./new/order-form-data";
import { OrderManagementDialog } from "./order-management-dialog";
import { requireUser } from "@/lib/auth";
import { can } from "@/lib/access";
import { parsePage } from "@/lib/pagination"; import { Pagination } from "../pagination";
import { TableSearch } from "../table-search";
import { FlashMessage } from "../flash-message";
import { getFlashMessage } from "@/lib/flash-message";
import { ItemQuantitySummary } from "../item-quantity-summary";
import { ExportDownloadButton } from "../exports/export-download-button";
import { orderSearchColumnOptions } from "@/domain/export-filters";
import { normalizeTableSearchColumn } from "@/lib/table-search-filter";
import { inclusiveDateRangeError } from "@/lib/date";
import {
  ORDER_STATUS_KINDS,
  isOrderStatusFilter,
  orderStatusLabel
} from "@/domain/order-status";

export const dynamic = "force-dynamic";

export default async function OrdersPage({
  searchParams
}: {
  searchParams?: Promise<{ page?: string; q?: string; searchBy?: string; status?: string; from?: string; to?: string }>;
}) {
  const params = await searchParams;
  const searchBy = normalizeTableSearchColumn(params?.searchBy, orderSearchColumnOptions);
  const statusParam = params?.status?.trim() ?? "";
  const status = isOrderStatusFilter(statusParam) ? statusParam : undefined;
  const fromValue = params?.from?.trim() ?? "";
  const toValue = params?.to?.trim() ?? "";
  const dateError = inclusiveDateRangeError(fromValue, toValue);
  const from = dateError ? "" : fromValue;
  const to = dateError ? "" : toValue;
  const [user, data, flash, editOptions] = await Promise.all([
    requireUser(),
    getOrderRows(parsePage(params?.page), params?.q?.trim(), searchBy, from, to, status),
    getFlashMessage(),
    getOrderFormData()
  ]);
  const orderRows = data.rows;
  const canWrite = can(user.role, "ORDER_WRITE");
  const canExport = can(user.role, "DATA_EXPORT");

  return (
    <AppShell
      active="/orders"
      title="주문 관리"
      description="거래처 주문을 접수하고 출고 대기 상태까지 추적합니다."
      action={canWrite ? "주문 등록" : undefined}
      actionHref={canWrite ? "/orders/new" : undefined}
    >
      <FlashMessage value={flash} />
      {dateError ? <div className="page-alert" role="alert">{dateError}</div> : null}
      <div className="table-filter-toolbar extended-filter-toolbar">
        <TableSearch
          columns={orderSearchColumnOptions}
          columnValue={searchBy}
          description="검색어, 주문 상태와 주문일을 조합해 주문 내역을 확인하세요."
          filters={[
            {
              label: "상태",
              name: "status",
              options: [
                { label: "전체", value: "ALL" },
                ...ORDER_STATUS_KINDS.map((value) => ({
                  label: orderStatusLabel(value),
                  value
                }))
              ],
              value: status
            },
            {
              kind: "date",
              group: "주문일",
              label: "시작일",
              max: toValue,
              name: "from",
              value: fromValue
            },
            {
              kind: "date",
              group: "주문일",
              label: "종료일",
              min: fromValue,
              name: "to",
              value: toValue
            }
          ]}
          pathname="/orders"
          placeholder="검색어 입력"
          title="주문 검색·기간"
          value={params?.q}
        />
        {canExport ? (
          <ExportDownloadButton
            disabled={Boolean(dateError)}
            fallbackFileName="주문-내역.xlsx"
            label="현재 조건 엑셀"
            query={{ report: "orders", q: params?.q, searchBy, status, from, to }}
          />
        ) : null}
      </div>
      <div className="shipment-page-grid order-list">
      <Panel title="주문 목록" note={`${orderSourceLabel(orderRows)} · 최근 주문 우선`}>
        <Table>
          <thead>
            <tr>
              <th>주문번호</th>
              <th>거래처</th>
              <th>주문일</th>
              <th>처리자</th>
              <th>품목</th>
              <th>메모</th>
              <th>첨부 이미지</th>
              <th>상태</th>
              {canWrite ? <th>처리</th> : null}
            </tr>
          </thead>
          <tbody>
            {orderRows.map((order) => (
              <tr key={order.id} className="shipment-row">
                <td className="shipment-row-number">{order.orderNo}</td>
                <td className="shipment-row-client">
                  <span className="stacked">
                    <strong>{order.clientName}</strong>
                    <small>{order.clientManager}</small>
                  </span>
                </td>
                <td className="shipment-row-date">{formatDate(order.orderDate)}</td>
                <td className="shipment-row-processor">{order.processorName}</td>
                <td className="shipment-row-items">
                  <ItemQuantitySummary
                    dialogSubtitle={order.orderNo}
                    items={order.itemDetails}
                    previewCount={4}
                  />
                </td>
                <td className="shipment-order-memo">{order.memo}</td>
                <td className={order.image ? "order-attachment" : "order-attachment-empty"}>
                  {order.image ? (
                    <span className="stacked">
                      <small>{order.image.fileName} · {Math.ceil(order.image.byteSize / 1024)} KB</small>
                      <a
                        aria-label={`${order.orderNo} 첨부 이미지 보기`}
                        className="table-action"
                        href={`/api/orders/${encodeURIComponent(order.id)}/image`}
                        rel="noopener noreferrer"
                        target="_blank"
                      >
                        이미지 보기
                      </a>
                    </span>
                  ) : "-"}
                </td>
                <td className="shipment-row-status"><StatusBadge status={order.status} /></td>
                {canWrite ? <td className="shipment-row-actions">{order.canEdit && order.source === "database" ? (
                  <OrderManagementDialog
                    allergens={editOptions.allergens}
                    clients={editOptions.clients}
                    order={order}
                  />
                ) : null}</td> : null}
              </tr>
            ))}
          </tbody>
        </Table>
        <Pagination page={data.page} pathname="/orders" preserve={{ q: params?.q, searchBy, status, from, to }} total={data.total} totalPages={data.totalPages} />
      </Panel>
      </div>
    </AppShell>
  );
}
