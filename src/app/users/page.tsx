import { requirePageRole } from "@/lib/auth";
import { AppShell, Panel, StatusBadge, Table } from "../reagent-ui";
import { SubmitButton } from "../submit-button";
import { createUser, resetUserPassword, toggleUserActive } from "./actions";
import { getUserRows, roleOptions, userSearchColumnOptions } from "./user-data";
import { RegistrationDialog } from "../registration-dialog";
import { parsePage } from "@/lib/pagination"; import { Pagination } from "../pagination";
import { TableSearch } from "../table-search";
import { FlashMessage } from "../flash-message";
import { getFlashMessage } from "@/lib/flash-message";
import { normalizeTableSearchColumn } from "@/lib/table-search-filter";
import { inclusiveDateRangeError } from "@/lib/date";

export const dynamic = "force-dynamic";

export default async function UsersPage({
  searchParams
}: {
  searchParams?: Promise<{ page?: string; q?: string; searchBy?: string; from?: string; to?: string }>;
}) {
  await requirePageRole(["ADMIN"]);

  const params=await searchParams; const searchBy=normalizeTableSearchColumn(params?.searchBy, userSearchColumnOptions); const dateError=inclusiveDateRangeError(params?.from,params?.to); const from=dateError?"":params?.from?.trim()??""; const to=dateError?"":params?.to?.trim()??""; const [data, flash]=await Promise.all([getUserRows(parsePage(params?.page), params?.q?.trim(), searchBy, from, to), getFlashMessage()]); const users=data.rows;

  return (
    <AppShell
      active="/users"
      title="사용자 관리"
      description="내부 사용자 계정과 업무 권한을 관리합니다."
    >
      <FlashMessage value={flash} />

      <div className="page-toolbar"><RegistrationDialog title="사용자 등록" triggerLabel="사용자 등록"><form action={createUser} className="entry-form compact-entry-form"><label>아이디<input name="loginId" placeholder="예: order01" required /></label><label>이름<input name="name" placeholder="사용자 이름" required /></label><label>임시 비밀번호<input minLength={8} name="password" placeholder="8자 이상" required type="password" /></label><label>역할<select defaultValue="VIEWER" name="role" required>{roleOptions.map((role) => <option key={role.value} value={role.value}>{role.label}</option>)}</select></label><label>이메일<input name="email" placeholder="선택 입력" type="email" /></label><div className="form-actions"><SubmitButton className="primary-button" pendingLabel="등록 중...">등록</SubmitButton></div></form></RegistrationDialog></div>
      {dateError ? <div className="page-alert" role="alert">{dateError}</div> : null}
      <TableSearch columns={userSearchColumnOptions} columnValue={searchBy} filters={[
        { kind: "date", group: "등록일", label: "시작일", max: params?.to, name: "from", value: params?.from },
        { kind: "date", group: "등록일", label: "종료일", min: params?.from, name: "to", value: params?.to }
      ]} pathname="/users" placeholder="검색어 입력" value={params?.q} />
      <div>
        <Panel title="사용자 목록" note={`${users.length}명`}>
          <Table>
            <thead>
              <tr>
                <th>아이디</th>
                <th>이름</th>
                <th>이메일</th>
                <th>역할</th>
                <th>비밀번호</th>
                <th>등록일</th>
                <th>상태</th>
                <th>계정 처리</th>
                <th>비밀번호 재설정</th>
              </tr>
            </thead>
            <tbody>
              {users.map((user) => (
                <tr key={user.id}>
                  <td>{user.loginId}</td>
                  <td>{user.name}</td>
                  <td>{user.email}</td>
                  <td>{user.roleLabel}</td>
                  <td>{user.mustChangePassword ? "변경 필요" : "완료"}</td>
                  <td>{user.createdAt.replaceAll("-", ".")}</td>
                  <td><StatusBadge status={user.active ? "정상" : "취소"} /></td>
                  <td>
                    <form action={toggleUserActive}>
                      <input name="userId" type="hidden" value={user.id} />
                      <SubmitButton className={user.active ? "table-action danger" : "table-action"} confirmMessage={`${user.name} 사용자를 ${user.active ? "비활성화" : "활성화"}하시겠습니까?`} pendingLabel="처리 중...">
                        {user.active ? "비활성화" : "활성화"}
                      </SubmitButton>
                    </form>
                  </td>
                  <td>
                    <form action={resetUserPassword} className="inline-password-form">
                      <input name="userId" type="hidden" value={user.id} />
                      <input minLength={8} name="password" placeholder="임시 비밀번호" required type="password" />
                      <SubmitButton className="table-action" confirmMessage={`${user.name} 사용자의 비밀번호를 입력한 임시 비밀번호로 재설정하시겠습니까? 다음 로그인 시 비밀번호 변경이 필요합니다.`} pendingLabel="재설정 중...">
                        재설정
                      </SubmitButton>
                    </form>
                  </td>
                </tr>
              ))}
            </tbody>
          </Table>
        </Panel>
        <Pagination page={data.page} pathname="/users" preserve={{ q: params?.q, searchBy, from, to }} total={data.total} totalPages={data.totalPages} />

      </div>
    </AppShell>
  );
}
