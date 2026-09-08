import {
  LOT_STATUS_KINDS,
  lotStatusLabel,
  type LotStatusFilter
} from "@/domain/lot-status";
import type { WarehouseKind, WarehouseOption } from "@/domain/warehouse";
import { TableSearch } from "../table-search";
import { DEFAULT_LOT_SORT, type LotSortKind } from "./lot-data";
import { lotSearchColumnOptions } from "@/domain/export-filters";

type LotTableFiltersProps = {
  expirationFrom?: string;
  expirationTo?: string;
  q?: string;
  receivedFrom?: string;
  receivedTo?: string;
  searchBy: string;
  status?: LotStatusFilter;
  warehouse?: WarehouseKind;
  sort: LotSortKind;
  warehouses: readonly WarehouseOption[];
};

const lotStatusOptions = [
  { label: "재고 보유", value: "" },
  { label: "전체", value: "ALL" },
  ...LOT_STATUS_KINDS.map((status) => ({
    label: lotStatusLabel(status),
    value: status
  }))
];

export function LotTableFilters({ expirationFrom, expirationTo, q, receivedFrom, receivedTo, searchBy, status, warehouse, sort, warehouses }: LotTableFiltersProps) {
  return (
    <TableSearch
      columns={lotSearchColumnOptions}
      columnValue={searchBy}
      description="검색어, 재고 상태와 창고를 조합해 필요한 재고를 확인하세요."
      filters={[
        {
          label: "상태",
          name: "status",
          options: lotStatusOptions,
          value: status
        },
        {
          label: "창고",
          name: "warehouse",
          options: [{ label: "전체 창고", value: "" }, ...warehouses.map((item) => ({ label: item.name, value: item.code }))],
          value: warehouse
        },
        { kind: "date", group: "입고일", label: "시작일", max: receivedTo, name: "receivedFrom", value: receivedFrom },
        { kind: "date", group: "입고일", label: "종료일", min: receivedFrom, name: "receivedTo", value: receivedTo },
        { kind: "date", group: "유통기한", label: "시작일", max: expirationTo, name: "expirationFrom", value: expirationFrom },
        { kind: "date", group: "유통기한", label: "종료일", min: expirationFrom, name: "expirationTo", value: expirationTo }
      ]}
      pathname="/lots"
      placeholder="검색어 입력"
      preserve={{ sort: sort === DEFAULT_LOT_SORT ? undefined : sort }}
      title="재고 검색"
      value={q}
    />
  );
}
