"use client";

import { Search } from "lucide-react";
import { useState } from "react";
import type { TableSearchColumnOption } from "@/lib/table-search-filter";

export type TableSearchQueryOptions = Readonly<Partial<Record<string, readonly TableSearchColumnOption[]>>>;

type TableSearchQueryFieldsProps = {
  columnName: string;
  columns: readonly TableSearchColumnOption[];
  expanded: boolean;
  initialColumn: string;
  initialQuery: string;
  paramName: string;
  placeholder: string;
  queryOptions?: TableSearchQueryOptions;
};

export function TableSearchQueryFields({
  columnName,
  columns,
  expanded,
  initialColumn,
  initialQuery,
  paramName,
  placeholder,
  queryOptions
}: TableSearchQueryFieldsProps) {
  const [column, setColumn] = useState(initialColumn);
  const [queryDefault, setQueryDefault] = useState(initialQuery);
  const options = queryOptions?.[column];
  const columnLabel = columns.find((option) => option.value === column)?.label ?? "검색어";

  return (
    <>
      {columns.length > 0 ? (
        <label className="table-search-field table-search-secondary table-search-column">
          <span className={expanded ? "table-search-label" : "visually-hidden"}>검색 구분</span>
          <select
            aria-label={expanded ? undefined : "검색 구분"}
            defaultValue={initialColumn}
            name={columnName}
            onChange={(event) => {
              const nextColumn = event.currentTarget.value;
              if (options !== queryOptions?.[nextColumn]) setQueryDefault("");
              setColumn(nextColumn);
            }}
          >
            {columns.map((option) => (
              <option key={option.value} value={option.value}>{option.label}</option>
            ))}
          </select>
        </label>
      ) : null}

      {options ? (
        <label className="table-search-field table-search-query table-search-secondary">
          <span className={expanded ? "table-search-label" : "visually-hidden"}>{columnLabel}</span>
          <select defaultValue={queryDefault} key={column} name={paramName}>
            {queryDefault && !options.some((option) => option.value === queryDefault) ? (
              <option hidden value={queryDefault}>{queryDefault}</option>
            ) : null}
            {options.map((option) => (
              <option key={option.value} value={option.value}>{option.label}</option>
            ))}
          </select>
        </label>
      ) : (
        <label className="table-search-field table-search-query">
          {expanded ? <span className="table-search-label">검색어</span> : null}
          <span className="table-search-input">
            <Search aria-hidden="true" size={17} />
            <input
              aria-label={expanded ? undefined : placeholder}
              defaultValue={queryDefault}
              maxLength={200}
              name={paramName}
              placeholder={placeholder}
              type="search"
            />
          </span>
        </label>
      )}
    </>
  );
}
