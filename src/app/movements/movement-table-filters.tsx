import {
  STOCK_MOVEMENT_KINDS,
  stockMovementTypeLabel,
  type StockMovementKind
} from "@/domain/stock-movement-presentation";
import type { WarehouseKind, WarehouseOption } from "@/domain/warehouse";
import { TableSearch } from "../table-search";
import { movementSearchColumnOptions } from "@/domain/export-filters";

type MovementTableFiltersProps = {
  from?: string;
  q?: string;
  searchBy: string;
  type?: StockMovementKind;
  to?: string;
  warehouse?: WarehouseKind;
  warehouses: readonly WarehouseOption[];
};

const movementTypeOptions = [
  { label: "전체 구분", value: "" },
  ...STOCK_MOVEMENT_KINDS.map((kind) => ({
    label: stockMovementTypeLabel(kind),
    value: kind
  }))
];

export function MovementTableFilters({ from, q, searchBy, type, to, warehouse, warehouses }: MovementTableFiltersProps) {
  return (
    <TableSearch
      columns={movementSearchColumnOptions}
      columnValue={searchBy}
      description="검색어와 구분을 조합해 원하는 이력만 확인하세요."
      filters={[
        {
          label: "구분",
          name: "type",
          options: movementTypeOptions,
          value: type
        },
        {
          label: "창고",
          name: "warehouse",
          options: [{ label: "전체 창고", value: "" }, ...warehouses.map((item) => ({ label: item.name, value: item.code }))],
          value: warehouse
        },
        { kind: "date", group: "처리일", label: "시작일", max: to, name: "from", value: from },
        { kind: "date", group: "처리일", label: "종료일", min: from, name: "to", value: to }
      ]}
      pathname="/movements"
      placeholder="검색어 입력"
      title="이력 검색"
      value={q}
    />
  );
}
