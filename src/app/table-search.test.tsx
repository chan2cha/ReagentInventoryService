import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/form", () => ({
  default: ({ action: _action, children, ...props }: { action: string; children: ReactNode }) => (
    <form {...props}>{children}</form>
  )
}));

vi.mock("./progress-link", () => ({
  ProgressLink: ({ children, href, ...props }: { children: ReactNode; href: string }) => (
    <a href={href} {...props}>{children}</a>
  )
}));

vi.mock("./table-search-submit", () => ({
  TableSearchSubmit: () => <button type="submit">조회</button>
}));

import { TableSearch } from "./table-search";

const searchColumns = [
  { label: "전체", value: "ALL" },
  { label: "시약명", value: "name" },
  { label: "시약 코드", value: "code" }
];

const statusFilter = {
  label: "상태",
  name: "status",
  options: [{ label: "전체", value: "" }, { label: "정상", value: "NORMAL" }],
  value: "NORMAL"
};

describe("TableSearch", () => {
  it("renders a shared search-column selector next to the query", () => {
    const markup = renderToStaticMarkup(
      <TableSearch
        columns={searchColumns}
        columnValue="code"
        pathname="/allergens"
        placeholder="검색"
      />
    );

    expect(markup).toContain('name="searchBy"');
    expect(markup).toContain('<option value="code" selected="">시약 코드</option>');
    expect(markup).toContain('name="q"');
    expect(markup).toContain("table-search-compact");
  });

  it("supports separate column parameter names for two searches on one page", () => {
    const markup = renderToStaticMarkup(
      <TableSearch
        columnName="historySearchBy"
        columns={searchColumns}
        columnValue="name"
        paramName="historyQ"
        pathname="/shipments"
        placeholder="검색"
      />
    );

    expect(markup).toContain('name="historySearchBy"');
    expect(markup).toContain('name="historyQ"');
  });

  it("renders a preset query selector when the status search column is selected", () => {
    const markup = renderToStaticMarkup(
      <TableSearch
        columnName="historySearchBy"
        columns={[...searchColumns, { label: "상태", value: "status" }]}
        columnValue="status"
        paramName="historyQ"
        pathname="/shipments"
        placeholder="검색어 입력"
        queryOptions={{ status: [
          { label: "전체 상태", value: "" },
          { label: "정상 출고", value: "정상 출고" },
          { label: "부분 출고", value: "부분 출고" },
          { label: "취소", value: "취소" }
        ] }}
        value="부분 출고"
      />
    );

    expect(markup).toContain('<option value="status" selected="">상태</option>');
    expect(markup).toContain('<select name="historyQ">');
    expect(markup).toContain('<option value="부분 출고" selected="">부분 출고</option>');
    expect(markup).not.toContain('type="search"');
  });

  it("keeps the text query when a column without preset values is selected", () => {
    const markup = renderToStaticMarkup(
      <TableSearch
        columns={[...searchColumns, { label: "상태", value: "status" }]}
        columnValue="name"
        pathname="/shipments"
        placeholder="검색어 입력"
        queryOptions={{ status: [{ label: "접수", value: "접수" }] }}
        value="시약"
      />
    );

    expect(markup).toContain('type="search"');
    expect(markup).toContain('value="시약"');
    expect(markup).not.toContain('<select name="q">');
  });

  it("preserves a previously submitted free-text status query in the selector", () => {
    const markup = renderToStaticMarkup(
      <TableSearch
        columns={[{ label: "상태", value: "status" }]}
        columnValue="status"
        pathname="/shipments"
        placeholder="검색어 입력"
        queryOptions={{ status: [
          { label: "전체 상태", value: "" },
          { label: "정상 출고", value: "정상 출고" }
        ] }}
        value="정상"
      />
    );

    expect(markup).toContain('<option hidden="" value="정상" selected="">정상</option>');
  });

  it("keeps the legacy single-filter prop working", () => {
    const markup = renderToStaticMarkup(
      <TableSearch
        filter={statusFilter}
        pathname="/lots"
        placeholder="재고 검색"
      />
    );

    expect(markup).toContain('name="status"');
    expect(markup).toContain("1개 조건이 적용되어 있습니다.");
    expect(markup).not.toContain("table-search-multi-filter");
  });

  it("renders and counts multiple filters together with the query", () => {
    const markup = renderToStaticMarkup(
      <TableSearch
        filters={[
          statusFilter,
          {
            label: "창고",
            name: "warehouse",
            options: [{ label: "전체 창고", value: "" }, { label: "검체", value: "SAMPLE" }],
            value: "SAMPLE"
          }
        ]}
        pathname="/lots"
        placeholder="재고 검색"
        value="EGG"
      />
    );

    expect(markup).toContain('name="status"');
    expect(markup).toContain('name="warehouse"');
    expect(markup).toContain("3개 조건이 적용되어 있습니다.");
    expect(markup).toContain("table-search-multi-filter");
  });

  it("renders inclusive date-range fields with native range constraints", () => {
    const markup = renderToStaticMarkup(
      <TableSearch
        filters={[
          {
            kind: "date",
            group: "주문일",
            label: "시작일",
            max: "2026-07-21",
            name: "from",
            value: "2026-07-01"
          },
          {
            kind: "date",
            group: "주문일",
            label: "종료일",
            min: "2026-07-01",
            name: "to",
            value: "2026-07-21"
          }
        ]}
        pathname="/orders"
        placeholder="주문 검색"
      />
    );

    const fromInput = markup.match(/<input[^>]*name="from"[^>]*\/>/)?.[0] ?? "";
    const toInput = markup.match(/<input[^>]*name="to"[^>]*\/>/)?.[0] ?? "";
    expect(fromInput).toContain('max="2026-07-21"');
    expect(fromInput).toContain('type="date"');
    expect(toInput).toContain('min="2026-07-01"');
    expect(toInput).toContain('type="date"');
    expect(markup).toContain("table-search-multi-filter");
    expect(markup).toContain("table-search-primary-controls");
    expect(markup).toContain("table-search-final-row");
    expect(markup).not.toContain("table-search-heading");
    expect(markup).toContain('aria-label="상세 검색 조건"');
    expect(markup).toContain("table-search-date-group");
    expect(markup).toContain("<span>주문일</span>");
    expect(markup.lastIndexOf("<button")).toBeGreaterThan(markup.indexOf('name="to"'));
  });

  it("separates multiple date ranges into named cards", () => {
    const markup = renderToStaticMarkup(
      <TableSearch
        filters={[
          { kind: "date", group: "입고일", label: "시작일", name: "receivedFrom" },
          { kind: "date", group: "입고일", label: "종료일", name: "receivedTo" },
          { kind: "date", group: "유통기한", label: "시작일", name: "expirationFrom" },
          { kind: "date", group: "유통기한", label: "종료일", name: "expirationTo" }
        ]}
        pathname="/lots"
        placeholder="재고 검색"
      />
    );

    expect(markup.match(/<fieldset/g)).toHaveLength(2);
    expect(markup).toContain("<span>입고일</span>");
    expect(markup).toContain("<span>유통기한</span>");
  });

  it("sizes select filters from their longest option label", () => {
    const markup = renderToStaticMarkup(
      <TableSearch
        filters={[{
          label: "창고",
          name: "warehouse",
          options: [
            { label: "전체 창고", value: "" },
            { label: "임금빈 재고 (다원메디컬)", value: "LGB" }
          ]
        }]}
        pathname="/lots"
        placeholder="재고 검색"
      />
    );

    expect(markup).toContain("--table-search-select-width:29ch");
  });
});
