import { can } from "@/lib/access";
import { requireUser } from "@/lib/auth";
import { getFlashMessage } from "@/lib/flash-message";
import { parsePage } from "@/lib/pagination";
import { getWarehouseOptions } from "@/lib/warehouse-data";
import { warehouseLabel } from "@/domain/warehouse";
import { AppShell, Panel, StatusBadge, Table } from "../reagent-ui";
import { FlashMessage } from "../flash-message";
import { Pagination } from "../pagination";
import { TableSearch } from "../table-search";
import { getReceivingAllergens } from "../receiving/receiving-data";
import { ReceivingManagementDialog } from "./receiving-management-dialog";
import { getReceivingRows, isReceivingStatusFilter, receivingSearchColumnOptions } from "./receiving-data";
import { normalizeTableSearchColumn } from "@/lib/table-search-filter";
import { inclusiveDateRangeError } from "@/lib/date";

export const dynamic = "force-dynamic";

export default async function ReceivingsPage({
  searchParams
}: {
  searchParams?: Promise<{ page?: string; q?: string; searchBy?: string; status?: string; warehouse?: string; from?: string; to?: string }>;
}) {
  const params = await searchParams;
  const searchBy = normalizeTableSearchColumn(params?.searchBy, receivingSearchColumnOptions);
  const dateError = inclusiveDateRangeError(params?.from, params?.to);
  const from = dateError ? "" : params?.from?.trim() ?? "";
  const to = dateError ? "" : params?.to?.trim() ?? "";
  const [user, flash, allergens, activeWarehouses, allWarehouses] = await Promise.all([
    requireUser(),
    getFlashMessage(),
    getReceivingAllergens(),
    getWarehouseOptions(),
    getWarehouseOptions(false)
  ]);
  const statusParam = params?.status?.trim() ?? "";
  const status = isReceivingStatusFilter(statusParam) ? statusParam : undefined;
  const warehouseParam = params?.warehouse?.trim() ?? "";
  const warehouse = allWarehouses.some((item) => item.code === warehouseParam) ? warehouseParam : undefined;
  const data = await getReceivingRows(parsePage(params?.page), {
    q: params?.q,
    searchBy,
    status,
    warehouse,
    from,
    to
  });
  const canWrite = can(user.role, "STOCK_WRITE");
  const databaseAllergens = allergens.filter((allergen) => allergen.source === "database");

  return (
    <AppShell
      active="/receivings"
      title="입고 관리"
      description="동일 LOT의 반복 입고를 건별로 조회하고 오등록 정보를 정정하거나 취소합니다."
      action={canWrite ? "새 입고 등록" : undefined}
      actionHref={canWrite ? "/receiving" : undefined}
    >
      <FlashMessage value={flash} />
      {dateError ? <div className="page-alert" role="alert">{dateError}</div> : null}
      <div className="table-filter-toolbar extended-filter-toolbar">
        <TableSearch
          columns={receivingSearchColumnOptions}
          columnValue={searchBy}
          filters={[
            { label: "상태", name: "status", value: status, options: [
              { label: "전체", value: "ALL" },
              { label: "정상", value: "ACTIVE" },
              { label: "취소", value: "CANCELLED" }
            ] },
            { label: "창고", name: "warehouse", value: warehouse, options: [
              { label: "전체 창고", value: "" },
              ...allWarehouses.map((item) => ({ label: item.name, value: item.code }))
            ] },
            { kind: "date", group: "입고일", label: "시작일", max: params?.to, name: "from", value: params?.from },
            { kind: "date", group: "입고일", label: "종료일", min: params?.from, name: "to", value: params?.to }
          ]}
          pathname="/receivings"
          placeholder="검색어 입력"
          title="입고 내역 검색"
          value={params?.q}
        />
      </div>

      <Panel title="입고 건별 내역" note={`전체 ${data.total}건`}>
        <Table>
          <thead>
            <tr>
              <th>입고일</th><th>시약 / 제조번호</th><th>창고</th><th>입고수량</th><th>현재 창고재고</th><th>등록방식</th><th>메모</th><th>상태</th><th>등록자</th>
              {canWrite ? <th>관리</th> : null}
            </tr>
          </thead>
          <tbody>
            {data.rows.map((receiving) => (
              <tr key={receiving.id}>
                <td>{receiving.receivedDate}</td>
                <td><span className="stacked"><strong>{receiving.allergenName}</strong><small>{receiving.allergenCode} · {receiving.lotNo} · {receiving.expirationDate}</small></span></td>
                <td>{warehouseLabel(receiving.warehouse, allWarehouses)}</td>
                <td>{receiving.quantity}</td>
                <td>{receiving.currentWarehouseQuantity}</td>
                <td>{receiving.originLabel}</td>
                <td>{receiving.memo || "-"}</td>
                <td><StatusBadge status={receiving.statusLabel} /></td>
                <td>{receiving.creatorName}</td>
                {canWrite ? (
                  <td>
                    {receiving.status === "ACTIVE" ? (
                      <ReceivingManagementDialog
                        allergens={databaseAllergens}
                        canCancel={user.role === "ADMIN"}
                        receiving={receiving}
                        warehouses={activeWarehouses}
                      />
                    ) : <span className="table-muted" title={receiving.cancellationReason}>취소됨</span>}
                  </td>
                ) : null}
              </tr>
            ))}
            {data.rows.length === 0 ? <tr><td className="table-empty" colSpan={canWrite ? 10 : 9}>조건에 맞는 입고 내역이 없습니다.</td></tr> : null}
          </tbody>
        </Table>
      </Panel>
      <Pagination
        page={data.page}
        pathname="/receivings"
        preserve={{ q: params?.q, searchBy, status, warehouse, from, to }}
        total={data.total}
        totalPages={data.totalPages}
      />
    </AppShell>
  );
}
