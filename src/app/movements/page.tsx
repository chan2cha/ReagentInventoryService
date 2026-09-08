import { AppShell, Panel, StatusBadge, Table } from "../reagent-ui";
import { formatDate, getMovementRows, movementSourceLabel } from "./movement-data";
import { can } from "@/lib/access";
import { requireUser } from "@/lib/auth";
import {
  isStockMovementKind,
  stockMovementTypeLabel
} from "@/domain/stock-movement-presentation";
import { parsePage } from "@/lib/pagination";
import { Pagination } from "../pagination";
import { ExportDownloadButton } from "../exports/export-download-button";
import { MovementTableFilters } from "./movement-table-filters";
import { warehouseLabel } from "@/domain/warehouse";
import { getWarehouseOptions } from "@/lib/warehouse-data";
import { movementSearchColumnOptions } from "@/domain/export-filters";
import { normalizeTableSearchColumn } from "@/lib/table-search-filter";
import { inclusiveDateRangeError } from "@/lib/date";

export const dynamic = "force-dynamic";

export default async function MovementsPage({ searchParams }: { searchParams?: Promise<{ page?: string; q?: string; searchBy?: string; type?: string; warehouse?: string; from?: string; to?: string }> }) {
  const params = await searchParams;
  const searchBy = normalizeTableSearchColumn(params?.searchBy, movementSearchColumnOptions);
  const dateError = inclusiveDateRangeError(params?.from, params?.to);
  const from = dateError ? "" : params?.from?.trim() ?? "";
  const to = dateError ? "" : params?.to?.trim() ?? "";
  const [user, warehouses, warehouseLabels] = await Promise.all([
    requireUser(), getWarehouseOptions(), getWarehouseOptions(false)
  ]);
  const typeParam = params?.type?.trim() ?? "";
  const movementType = isStockMovementKind(typeParam) ? typeParam : undefined;
  const warehouseParam = params?.warehouse?.trim() ?? "";
  const warehouse = warehouses.some((item) => item.code === warehouseParam) ? warehouseParam : undefined;
  const data = await getMovementRows(
    parsePage(params?.page),
    params?.q?.trim(),
    searchBy,
    movementType,
    warehouse,
    warehouseLabels,
    from,
    to
  );
  const movementRows = data.rows;
  const canExport = can(user.role, "DATA_EXPORT");

  return (
    <AppShell
      active="/movements"
      title="입출고 이력"
      description="입고, 출고, 창고이동, 조정, 폐기 및 출고취소/복구 내역을 제조번호별로 확인합니다."
    >
      {dateError ? <div className="page-alert" role="alert">{dateError}</div> : null}
      <div className="table-filter-toolbar extended-filter-toolbar">
        <MovementTableFilters from={params?.from} q={params?.q} searchBy={searchBy} to={params?.to} type={movementType} warehouse={warehouse} warehouses={warehouses} />
        {canExport ? (
          <ExportDownloadButton
            fallbackFileName="입출고-이력.xlsx"
            label="현재 조건 엑셀"
            disabled={Boolean(dateError)}
            query={{ report: "movements", q: params?.q, searchBy, from, to, type: movementType, warehouse }}
          />
        ) : null}
      </div>
      <Panel title="재고 이동 이력" note={`${movementSourceLabel(movementRows)} · 최신순${movementType ? ` · ${stockMovementTypeLabel(movementType)}` : ""}${warehouse ? ` · ${warehouseLabel(warehouse, warehouseLabels)}` : ""}`}>
        <Table>
          <thead>
            <tr>
              <th>일자</th>
              <th>구분</th>
              <th>시약명</th>
              <th>제조번호</th>
              <th>처리/출발 창고</th>
              <th>도착 창고</th>
              <th>수량</th>
              <th>메모</th>
            </tr>
          </thead>
          <tbody>
            {movementRows.map((movement) => (
              <tr key={movement.id}>
                <td>{formatDate(movement.date)}</td>
                <td><StatusBadge status={movement.type} /></td>
                <td>
                  <span className="stacked">
                    <strong>{movement.allergenName}</strong>
                    <small>{movement.allergenCode}</small>
                  </span>
                </td>
                <td>{movement.lotNo}</td>
                <td>{movement.warehouse}</td>
                <td>{movement.destinationWarehouse ?? "-"}</td>
                <td>{movement.quantity}</td>
                <td>{movement.memo}</td>
              </tr>
            ))}
          </tbody>
        </Table>
        <Pagination page={data.page} pathname="/movements" preserve={{ q: params?.q, searchBy, from, to, type: movementType, warehouse }} total={data.total} totalPages={data.totalPages} />
      </Panel>
    </AppShell>
  );
}
