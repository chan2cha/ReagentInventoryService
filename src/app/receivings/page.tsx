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
import { getReceivingRows, isReceivingStatusFilter } from "./receiving-data";

export const dynamic = "force-dynamic";

export default async function ReceivingsPage({
  searchParams
}: {
  searchParams?: Promise<{ page?: string; q?: string; status?: string; warehouse?: string; from?: string; to?: string }>;
}) {
  const params = await searchParams;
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
    status,
    warehouse,
    from: params?.from,
    to: params?.to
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
      <div className="table-filter-toolbar extended-filter-toolbar">
        <TableSearch
          filters={[
            { label: "상태", name: "status", value: status, options: [
              { label: "전체 상태", value: "ALL" },
              { label: "정상", value: "ACTIVE" },
              { label: "취소", value: "CANCELLED" }
            ] },
            { label: "창고", name: "warehouse", value: warehouse, options: [
              { label: "전체 창고", value: "" },
              ...allWarehouses.map((item) => ({ label: item.name, value: item.code }))
            ] },
            { kind: "date", label: "입고일 시작", name: "from", value: params?.from },
            { kind: "date", label: "입고일 종료", name: "to", value: params?.to }
          ]}
          pathname="/receivings"
          placeholder="시약명, 코드, 제조번호, 메모 검색"
          title="입고 내역 검색"
          value={params?.q}
        />
      </div>

      <Panel title="입고 건별 내역" note={`전체 ${data.total}건`}>
        <Table>
          <thead>
            <tr>
              <th>입고일</th><th>시약 / 제조번호</th><th>창고</th><th>입고수량</th><th>현재 창고재고</th><th>등록방식</th><th>상태</th><th>등록자</th>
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
            {data.rows.length === 0 ? <tr><td className="table-empty" colSpan={canWrite ? 9 : 8}>조건에 맞는 입고 내역이 없습니다.</td></tr> : null}
          </tbody>
        </Table>
      </Panel>
      <Pagination
        page={data.page}
        pathname="/receivings"
        preserve={{ q: params?.q, status, warehouse, from: params?.from, to: params?.to }}
        total={data.total}
        totalPages={data.totalPages}
      />
    </AppShell>
  );
}
