export const ALL_TABLE_SEARCH_COLUMNS = "ALL";

export type TableSearchColumnOption = {
  label: string;
  value: string;
};

export type TableSearchColumnDefinition<TWhere extends object> = TableSearchColumnOption & {
  where: (query: string) => TWhere;
};

export function tableSearchColumnOptions(
  columns: readonly Pick<TableSearchColumnDefinition<object>, "label" | "value">[]
): readonly TableSearchColumnOption[] {
  return [
    { label: "전체", value: ALL_TABLE_SEARCH_COLUMNS },
    ...columns.map(({ label, value }) => ({ label, value }))
  ];
}

export function normalizeTableSearchColumn(
  value: string | undefined,
  options: readonly TableSearchColumnOption[]
) {
  const normalized = value?.trim() ?? "";

  return options.some((option) => option.value === normalized)
    ? normalized
    : ALL_TABLE_SEARCH_COLUMNS;
}

export function tableSearchColumnLabel(
  value: string | undefined,
  options: readonly TableSearchColumnOption[]
) {
  const normalized = normalizeTableSearchColumn(value, options);
  return options.find((option) => option.value === normalized)?.label ?? "전체";
}

export function buildTableSearchWhere<TWhere extends object>(
  query: string | undefined,
  selectedColumn: string | undefined,
  columns: readonly TableSearchColumnDefinition<TWhere>[]
): TWhere | { OR: TWhere[] } | Record<string, never> {
  const normalizedQuery = query?.trim() ?? "";

  if (!normalizedQuery) return {};

  const selected = columns.find((column) => column.value === selectedColumn);
  if (selected) return selected.where(normalizedQuery);

  return { OR: columns.map((column) => column.where(normalizedQuery)) };
}

export function matchesTableSearchColumn(
  query: string | undefined,
  selectedColumn: string | undefined,
  values: Record<string, string | null | undefined>
) {
  const normalizedQuery = query?.trim().toLocaleLowerCase("ko-KR") ?? "";
  if (!normalizedQuery) return true;

  const selectedValue = selectedColumn && selectedColumn !== ALL_TABLE_SEARCH_COLUMNS
    ? values[selectedColumn]
    : undefined;
  const candidates = selectedColumn && selectedColumn !== ALL_TABLE_SEARCH_COLUMNS
    ? [selectedValue]
    : Object.values(values);

  return candidates.some((value) => value?.toLocaleLowerCase("ko-KR").includes(normalizedQuery));
}
