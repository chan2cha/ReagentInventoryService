import { CalendarDays, RotateCcw, Search } from "lucide-react";
import type { Route } from "next";
import Form from "next/form";
import type { CSSProperties } from "react";
import type { TableSearchColumnOption } from "@/lib/table-search-filter";
import { TableSearchResetLink } from "./table-search-reset-link";
import { TableSearchSubmit } from "./table-search-submit";

type TableSearchOption = {
  label: string;
  value: string;
};

type TableSearchSelectFilter = {
  kind?: "select";
  label: string;
  name: string;
  options: readonly TableSearchOption[];
  value?: string;
};

type TableSearchDateFilter = {
  group?: string;
  kind: "date";
  label: string;
  max?: string;
  min?: string;
  name: string;
  value?: string;
};

type TableSearchFilter = TableSearchSelectFilter | TableSearchDateFilter;

type TableSearchProps = {
  columnName?: string;
  columns?: readonly TableSearchColumnOption[];
  columnValue?: string;
  description?: string;
  filter?: TableSearchFilter;
  filters?: readonly TableSearchFilter[];
  paramName?: string;
  pathname: Route;
  placeholder: string;
  preserve?: Record<string, string | undefined>;
  title?: string;
  value?: string;
};

function selectWidth(options: readonly TableSearchOption[]) {
  const longest = options.reduce((width, option) => {
    const optionWidth = Array.from(option.label).reduce(
      (total, character) => total + (character.charCodeAt(0) > 127 ? 2 : 1),
      0
    );
    return Math.max(width, optionWidth);
  }, 0);

  return `${Math.min(32, Math.max(12, longest + 5))}ch`;
}

export function TableSearch({
  columnName = "searchBy",
  columns = [],
  columnValue,
  filter,
  filters,
  paramName = "q",
  pathname,
  placeholder,
  preserve = {},
  title = "목록 검색",
  value
}: TableSearchProps) {
  const query = value?.trim() ?? "";
  const selectedColumn = columnValue?.trim() || columns[0]?.value || "";
  const normalizedFilters = filters ?? (filter ? [filter] : []);
  const filterCount = Number(Boolean(query)) + normalizedFilters.reduce(
    (count, item) => count + Number(Boolean(item.value?.trim())),
    0
  );
  const hasFilters = filterCount > 0;
  const isExpanded = normalizedFilters.length > 0;
  const hasMultipleFilters = normalizedFilters.length > 1;
  const hasColumns = columns.length > 0;
  const standaloneFilters = normalizedFilters.filter(
    (item) => item.kind !== "date" || !item.group
  );
  const dateFilterGroups = normalizedFilters.reduce<Array<{
    filters: TableSearchDateFilter[];
    label: string;
  }>>((groups, item) => {
    if (item.kind !== "date" || !item.group) return groups;
    const group = groups.find((candidate) => candidate.label === item.group);

    if (group) {
      group.filters.push(item);
    } else {
      groups.push({ filters: [item], label: item.group });
    }

    return groups;
  }, []);
  const resetQuery = new URLSearchParams();

  for (const [key, item] of Object.entries(preserve)) {
    if (item) resetQuery.set(key, item);
  }

  const resetHref = resetQuery.size ? `${pathname}?${resetQuery}` : pathname;
  const formStateKey = [
    `${paramName}:${query}`,
    `${columnName}:${selectedColumn}`,
    ...normalizedFilters.map(
      (item) => `${item.name}:${item.value?.trim() ?? ""}`
    )
  ].join("\u0000");

  return (
    <Form
      action={pathname}
      aria-label={title}
      className={`table-search ${isExpanded ? "table-search-expanded" : "table-search-compact"}${hasMultipleFilters ? " table-search-multi-filter" : ""}${hasColumns ? " table-search-with-columns" : ""}`}
      key={formStateKey}
    >
      {Object.entries(preserve).map(([key, item]) => (
        item ? <input key={key} name={key} type="hidden" value={item} /> : null
      ))}

      <div className="table-search-controls">
        <div className="table-search-primary-controls">
          {columns.length > 0 ? (
            <label className="table-search-field table-search-secondary table-search-column">
              <span className={isExpanded ? "table-search-label" : "visually-hidden"}>검색 구분</span>
              <select aria-label={isExpanded ? undefined : "검색 구분"} defaultValue={selectedColumn} name={columnName}>
                {columns.map((option) => (
                  <option key={option.value} value={option.value}>{option.label}</option>
                ))}
              </select>
            </label>
          ) : null}

          <label className="table-search-field table-search-query">
            {isExpanded ? <span className="table-search-label">검색어</span> : null}
            <span className="table-search-input">
              <Search aria-hidden="true" size={17} />
              <input
                aria-label={isExpanded ? undefined : placeholder}
                defaultValue={query}
                maxLength={200}
                name={paramName}
                placeholder={placeholder}
                type="search"
              />
            </span>
          </label>

          {!isExpanded && hasFilters ? (
            <TableSearchResetLink className="table-search-reset" href={resetHref as never}>
              <RotateCcw aria-hidden="true" size={15} />
              <span>초기화</span>
            </TableSearchResetLink>
          ) : null}

          {!isExpanded ? <TableSearchSubmit /> : null}
        </div>

        {isExpanded ? (
          <div className="table-search-final-row">
            <div aria-label="상세 검색 조건" className="table-search-filter-controls" role="group">
              {standaloneFilters.map((item) => (
                <label
                  className="table-search-field table-search-secondary"
                  key={item.name}
                  style={item.kind === "date" ? undefined : {
                    "--table-search-select-width": selectWidth(item.options)
                  } as CSSProperties}
                >
                  <span className="table-search-label">{item.label}</span>
                  {item.kind === "date" ? (
                    <input
                      defaultValue={item.value?.trim() ?? ""}
                      max={item.max || undefined}
                      min={item.min || undefined}
                      name={item.name}
                      type="date"
                    />
                  ) : (
                    <select defaultValue={item.value?.trim() ?? ""} name={item.name}>
                      {item.options.map((option) => (
                        <option key={option.value} value={option.value}>{option.label}</option>
                      ))}
                    </select>
                  )}
                </label>
              ))}
              {dateFilterGroups.map((group) => (
                <fieldset className="table-search-date-group" key={group.label}>
                  <legend>
                    <CalendarDays aria-hidden="true" size={15} />
                    <span>{group.label}</span>
                  </legend>
                  <div className="table-search-date-group-fields">
                    {group.filters.map((item) => (
                      <label className="table-search-field table-search-secondary" key={item.name}>
                        <span className="table-search-label">{item.label}</span>
                        <input
                          defaultValue={item.value?.trim() ?? ""}
                          max={item.max || undefined}
                          min={item.min || undefined}
                          name={item.name}
                          type="date"
                        />
                      </label>
                    ))}
                  </div>
                </fieldset>
              ))}
            </div>
            <div className="table-search-end-actions">
              {hasFilters ? (
                <TableSearchResetLink
                  aria-label="검색 조건 초기화"
                  className="table-search-reset"
                  href={resetHref as never}
                  title={`${filterCount}개 조건이 적용되어 있습니다.`}
                >
                  <RotateCcw aria-hidden="true" size={15} />
                  <span>초기화</span>
                </TableSearchResetLink>
              ) : null}
              <TableSearchSubmit />
            </div>
          </div>
        ) : null}
      </div>
    </Form>
  );
}
