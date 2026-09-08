import { requirePageRole } from "@/lib/auth";
import { AppShell, Panel, Table } from "../reagent-ui";
import { auditSearchColumnOptions, getAuditRows } from "./audit-data";
import { parsePage } from "@/lib/pagination";
import { Pagination } from "../pagination";
import { TableSearch } from "../table-search";
import { normalizeTableSearchColumn } from "@/lib/table-search-filter";
import { inclusiveDateRangeError } from "@/lib/date";

export const dynamic = "force-dynamic";

export default async function AuditPage({ searchParams }: { searchParams?: Promise<{ page?: string; q?: string; searchBy?: string; from?: string; to?: string }> }) {
  await requirePageRole(["ADMIN"]);
  const params = await searchParams;
  const searchBy = normalizeTableSearchColumn(params?.searchBy, auditSearchColumnOptions);
  const dateError = inclusiveDateRangeError(params?.from, params?.to);
  const from = dateError ? "" : params?.from?.trim() ?? "";
  const to = dateError ? "" : params?.to?.trim() ?? "";
  const data = await getAuditRows(parsePage(params?.page), params?.q?.trim(), searchBy, from, to);

  return (
    <AppShell active="/audit" title="감사 로그" description="중요 업무와 관리자 계정 작업의 처리 이력을 확인합니다.">
      {dateError ? <div className="page-alert" role="alert">{dateError}</div> : null}
      <TableSearch columns={auditSearchColumnOptions} columnValue={searchBy} filters={[
        { kind: "date", group: "처리일", label: "시작일", max: params?.to, name: "from", value: params?.from },
        { kind: "date", group: "처리일", label: "종료일", min: params?.from, name: "to", value: params?.to }
      ]} pathname="/audit" placeholder="검색어 입력" value={params?.q} />
      <Panel title="최근 감사 기록" note="최신순 · 페이지당 20건">
        <Table>
          <thead><tr><th>처리 시각</th><th>작업</th><th>대상</th><th>상세 내용</th><th>처리자</th></tr></thead>
          <tbody>
            {data.rows.map((row) => <tr key={row.id}><td>{row.date}</td><td>{row.action}</td><td>{row.entityType}</td><td>{row.description}</td><td>{row.actor}</td></tr>)}
            {data.rows.length === 0 ? <tr><td colSpan={5}>감사 기록이 없습니다.</td></tr> : null}
          </tbody>
        </Table>
        <Pagination page={data.page} pathname="/audit" preserve={{q:params?.q,searchBy,from,to}} total={data.total} totalPages={data.totalPages} />
      </Panel>
    </AppShell>
  );
}
