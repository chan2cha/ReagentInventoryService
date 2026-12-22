import { requirePageRole } from "@/lib/auth";
import { getFlashMessage } from "@/lib/flash-message";
import { AppShell, Panel, Table } from "@/app/reagent-ui";
import { FlashMessage } from "@/app/flash-message";
import { ReplacementCandidateActions } from "./replacement-candidate-dialog";
import { candidateSearchColumns, getReplacementData, historySearchColumns, replacementOriginOptions, replacementStatusOptions } from "./replacement-data";
import { OperationGuide, guideIcons } from "../operation-guide";
import { ExpiryDateSummary } from "../expiry-date-summary";
import { DefectReplacementDialog } from "./defect-replacement-dialog";
import { DefectReplacementManagementDialog } from "./defect-replacement-management-dialog";
import { ReplacementPolicyDialog } from "./replacement-policy-dialog";
import { ReplacementManagementDialog, ReplacementShipmentDialog } from "./replacement-shipment-dialog";
import { ProgressLink } from "../progress-link";
import { Pagination } from "../pagination";
import { TableSearch } from "../table-search";
import { parsePage } from "@/lib/pagination";
import { inclusiveDateRangeError, koreaDateKey } from "@/lib/date";
import { normalizeTableSearchColumn } from "@/lib/table-search-filter";

export const dynamic = "force-dynamic";
const statusLabel = { CONFIRMED: "교환 출고 대기", COMPLETED: "교환 완료", EXCLUDED: "교환 제외", CANCELLED: "교환 취소" } as const;
const statusTone = { CONFIRMED: "warn", COMPLETED: "ok", EXCLUDED: "muted", CANCELLED: "muted" } as const;
const dispositionLabel = { COLLECTED_DISPOSED: "회수 후 폐기", CLIENT_DISPOSED: "거래처 현장 폐기", NOT_COLLECTED: "미회수", COLLECTED_PENDING_DISPOSAL: "회수 · 폐기 대기" } as const;
const originLabel = { EXPIRY: "유통기한", PRODUCT_DEFECT: "제품 하자" } as const;

type Params = Record<string, string | undefined>;
export default async function ReplacementsPage({ searchParams }: { searchParams?: Promise<Params> }) {
  const user = await requirePageRole(["ADMIN", "SHIPMENT_MANAGER"]);
  const admin = user.role === "ADMIN";
  const params = await searchParams ?? {};
  const candidateSearchBy = normalizeTableSearchColumn(params.candidateSearchBy, candidateSearchColumns);
  const historySearchBy = normalizeTableSearchColumn(params.historySearchBy, historySearchColumns);
  const candidateDateError = inclusiveDateRangeError(params.candidateFrom, params.candidateTo);
  const historyDateError = inclusiveDateRangeError(params.historyFrom, params.historyTo);
  const shipmentDateError = inclusiveDateRangeError(params.historyShipFrom, params.historyShipTo);
  const filters = {
    ...params, candidateSearchBy, historySearchBy,
    candidatePage: parsePage(params.candidatePage), historyPage: parsePage(params.historyPage),
    ...(candidateDateError ? { candidateFrom: undefined, candidateTo: undefined } : {}),
    ...(historyDateError ? { historyFrom: undefined, historyTo: undefined } : {}),
    ...(shipmentDateError ? { historyShipFrom: undefined, historyShipTo: undefined } : {})
  };
  const [data, flash] = await Promise.all([getReplacementData(filters, admin), getFlashMessage()]);
  const today = koreaDateKey();
  const candidatePreserve = { historyPage: params.historyPage, historyQ: params.historyQ, historySearchBy, historyStatus: params.historyStatus, historyOrigin: params.historyOrigin, historyFrom: params.historyFrom, historyTo: params.historyTo, historyShipFrom: params.historyShipFrom, historyShipTo: params.historyShipTo, historyReturn: params.historyReturn };
  const historyPreserve = { candidatePage: params.candidatePage, candidateQ: params.candidateQ, candidateSearchBy, candidateFrom: params.candidateFrom, candidateTo: params.candidateTo };
  function summaryHref(status: string, anchor: string) {
    const query = new URLSearchParams();
    for (const [key, value] of Object.entries(historyPreserve)) if (value) query.set(key, value);
    if (status) query.set("historyStatus", status);
    return ("/replacements?" + query.toString() + "#" + anchor) as never;
  }

  return <AppShell active="/replacements" title="사후 관리" description="유통기한 임박 및 제품 하자 납품분의 교환과 회수 처리를 관리합니다." headerActions={admin ? <>
    <ReplacementPolicyDialog detectionDays={data.policy.detectionDays} minimumDeliveryShelfDays={data.policy.minimumShelfLifeDays} />
    <DefectReplacementDialog candidates={data.manualCandidates} />
  </> : undefined}>
    <FlashMessage value={flash} />
    {candidateDateError || historyDateError || shipmentDateError ? <p role="alert" className="management-delete-blocked">{candidateDateError || historyDateError || shipmentDateError}</p> : null}
    <Panel title="사후 관리 안내" note="현재 적용 기준">
      <OperationGuide items={[
        { title: "확인 대상 시점", description: <>원출고 LOT가 만료 <b>{data.policy.detectionDays}일 전</b>부터 확인 대상에 표시됩니다.</>, icon: guideIcons.Clock3, tone: "attention" },
        { title: "교환품 선택 기준", description: <>유통기한 교환은 최소 <b>{data.policy.minimumShelfLifeDays}일</b>의 잔여 기간이 필요하며, 제품 하자 교환은 출고일 기준 유효한 LOT를 사용합니다.</>, icon: guideIcons.PackageCheck, tone: "success" },
        { title: "수량 확정 전 확인", description: "거래처 잔량을 확인하고 교환 수량을 확정하세요.", icon: guideIcons.ShieldCheck }
      ]} />
    </Panel>
    <section className="stat-grid replacement-workflow-grid" aria-label="교환 현황">
      {[["교환 확인 대상", "candidates", ""], ["교환 출고 대기", "CONFIRMED", "CONFIRMED"], ["교환 완료", "COMPLETED", "COMPLETED"], ["교환 제외", "EXCLUDED", "EXCLUDED"], ["교환 취소", "CANCELLED", "CANCELLED"]].map(([label, key, status]) =>
        <ProgressLink className="stat-tile" key={key} href={summaryHref(status, key === "candidates" ? "replacement-candidates" : "replacement-history")}><span>{label}</span><strong>{data.summary[key] ?? 0}</strong></ProgressLink>)}
    </section>
    <div id="replacement-candidates">
      <Panel title="교환 확인 대상" note={data.candidateMeta.total + "건"}>
        <TableSearch pathname="/replacements" paramName="candidateQ" columnName="candidateSearchBy" columns={candidateSearchColumns} columnValue={candidateSearchBy} value={params.candidateQ} placeholder="검색어 입력" preserve={candidatePreserve} filters={[
          { kind: "date", group: "출고일자", label: "시작일", name: "candidateFrom", value: params.candidateFrom, max: params.candidateTo },
          { kind: "date", group: "출고일자", label: "종료일", name: "candidateTo", value: params.candidateTo, min: params.candidateFrom }
        ]} />
        <Table><thead><tr><th>거래처</th><th>주문번호</th><th>시약</th><th>원 제조번호</th><th>유통기한</th><th>원출고일</th><th>원출고 / 교환 가능</th><th>출고 메모</th><th>처리자</th><th>처리</th></tr></thead><tbody>
          {data.candidates.map((row) => <tr key={row.id}><td>{row.clientName}</td><td>{row.orderNo}</td><td>{row.allergenCode} · {row.allergenName}</td><td>{row.lotNo}</td><td><ExpiryDateSummary date={new Date(row.expirationDate)} daysRemaining={row.daysRemaining} /></td><td>{row.shipmentDate}</td><td>{row.shippedQuantity} / <strong>{row.remainingQuantity}</strong></td><td className="shipment-order-memo">{row.originalShipmentMemo}</td><td>{row.processorName}</td><td><ReplacementCandidateActions row={row} /></td></tr>)}
          {data.candidates.length === 0 ? <tr><td colSpan={10}>교환 확인 대상이 없습니다.</td></tr> : null}
        </tbody></Table>
        <Pagination {...data.candidateMeta} pathname="/replacements" paramName="candidatePage" preserve={{ ...candidatePreserve, candidateQ: params.candidateQ, candidateSearchBy, candidateFrom: params.candidateFrom, candidateTo: params.candidateTo }} />
      </Panel>
    </div>
    <div id="replacement-history">
      <Panel title="교환 처리 이력" note={data.historyMeta.total + "건"}>
        <nav aria-label="교환 상태 구분" className="shipment-order-tabs">
          {replacementStatusOptions.map((option) => <ProgressLink key={option.value} aria-current={(params.historyStatus ?? "") === option.value ? "page" : undefined} href={summaryHref(option.value, "replacement-history")}>{option.label}</ProgressLink>)}
        </nav>
        <TableSearch pathname="/replacements" paramName="historyQ" columnName="historySearchBy" columns={historySearchColumns} columnValue={historySearchBy} queryOptions={{ status: replacementStatusOptions }} value={params.historyQ} placeholder="검색어 입력" preserve={{ ...historyPreserve, historyStatus: params.historyStatus }} filters={[
          { label: "등록 구분", name: "historyOrigin", options: replacementOriginOptions, value: params.historyOrigin },
          { label: "회수 상태", name: "historyReturn", options: [{ value: "", label: "전체" }, ...Object.entries(dispositionLabel).map(([value, label]) => ({ value, label }))], value: params.historyReturn },
          { kind: "date", group: "교환 등록일", label: "시작일", name: "historyFrom", value: params.historyFrom, max: params.historyTo },
          { kind: "date", group: "교환 등록일", label: "종료일", name: "historyTo", value: params.historyTo, min: params.historyFrom },
          { kind: "date", group: "실제 출고일", label: "시작일", name: "historyShipFrom", value: params.historyShipFrom, max: params.historyShipTo },
          { kind: "date", group: "실제 출고일", label: "종료일", name: "historyShipTo", value: params.historyShipTo, min: params.historyShipFrom }
        ]} />
        <Table><thead><tr><th>교환번호 / 등록일</th><th>거래처 / 주문</th><th>시약</th><th>원 제조번호 / 출고일</th><th>교환 수량</th><th>등록 구분 / 사유</th><th>상태</th><th>교환 제조번호 / 실제 출고일</th><th>등록 / 출고 담당자</th><th>회수·폐기</th><th>처리</th></tr></thead><tbody>
          {data.replacements.map((row) => <tr key={row.id}><td><span className="stacked"><strong>{row.replacementNo}</strong><small>{row.createdAt}</small></span></td><td><span className="stacked">{row.clientName}<small>{row.orderNo}</small></span></td><td>{row.allergenCode} · {row.allergenName}</td><td><span className="stacked">{row.originalLotNo}<small>{row.shipmentDate}</small></span></td><td>{row.quantity}</td><td><span className="stacked"><strong>{originLabel[row.origin]}</strong>{row.reason ? <small>{row.reason}</small> : null}</span></td><td><span className="stacked"><span className={"status-badge " + statusTone[row.status]}>{statusLabel[row.status]}</span>{row.cancellationReason || row.exclusionReason ? <small>{row.cancellationReason || row.exclusionReason}</small> : null}</span></td><td><span className="stacked">{row.replacementLots}<small>{row.replacementDate || "-"}</small>{row.completedAt ? <small>전산 {row.completedAt}</small> : null}</span></td><td><span className="stacked">{row.creatorName}<small>{row.completerName}</small></span></td><td><span className="stacked">{row.disposition ? dispositionLabel[row.disposition] : "-"}<small>{row.returnDate}</small>{row.returnNote ? <small>{row.returnNote}</small> : null}</span></td><td><div className="table-actions">
            {row.status === "CONFIRMED" ? <ReplacementShipmentDialog row={row} today={today} minimumShelfLifeDays={data.policy.minimumShelfLifeDays} /> : null}
            {admin && row.canManageDefect ? <DefectReplacementManagementDialog replacement={row} candidates={data.manualCandidates} /> : null}
            {row.status !== "CANCELLED" && !row.canManageDefect ? <ReplacementManagementDialog row={row} today={today} canCancel minimumShelfLifeDays={data.policy.minimumShelfLifeDays} /> : null}
          </div></td></tr>)}
          {data.replacements.length === 0 ? <tr><td colSpan={11}>교환 처리 이력이 없습니다.</td></tr> : null}
        </tbody></Table>
        <Pagination {...data.historyMeta} pathname="/replacements" paramName="historyPage" preserve={{ ...historyPreserve, historyQ: params.historyQ, historySearchBy, historyStatus: params.historyStatus, historyOrigin: params.historyOrigin, historyFrom: params.historyFrom, historyTo: params.historyTo, historyShipFrom: params.historyShipFrom, historyShipTo: params.historyShipTo, historyReturn: params.historyReturn }} />
      </Panel>
    </div>
  </AppShell>;
}


