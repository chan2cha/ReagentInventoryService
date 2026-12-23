import Link from "next/link";
import { requirePageRole } from "@/lib/auth";
import { getFlashMessage } from "@/lib/flash-message";
import { prisma } from "@/lib/prisma";
import { AppShell, Panel, Table } from "../reagent-ui";
import { FlashMessage } from "../flash-message";
import { SubmitButton } from "../submit-button";
import { getOrderSets } from "./data";
import { SetEditor } from "./set-editor";
import { setOrderSetActive } from "./actions";

export const dynamic = "force-dynamic";

export default async function OrderSetsPage({ searchParams }: { searchParams: Promise<{ status?: string }> }) {
  await requirePageRole(["ADMIN", "ORDER_MANAGER"]);
  const active = (await searchParams).status !== "inactive";
  const [sets, allergens, flash] = await Promise.all([
    getOrderSets(active),
    prisma.allergen.findMany({
      where: { isActive: true }, select: { id: true, code: true, name: true }, orderBy: { code: "asc" }
    }),
    getFlashMessage()
  ]);
  return <AppShell active="/order-sets" title="세트 등록" description="주문에 자주 사용하는 시약과 기본 수량을 공용 세트로 관리합니다."
    headerActions={<SetEditor allergens={allergens} />}>
    <FlashMessage value={flash} />
    <Panel title="공용 세트 목록" note={`${sets.length}개`} headerAction={<nav aria-label="세트 사용 상태" className="table-actions">
      <Link className={active ? "primary-button" : "secondary-button"} aria-current={active ? "page" : undefined} href="/order-sets">사용 중</Link>
      <Link className={active ? "secondary-button" : "primary-button"} aria-current={active ? undefined : "page"} href="/order-sets?status=inactive">비활성</Link>
    </nav>}>
      <Table>
        <thead><tr><th>세트명</th><th>구성 품목 수</th><th>사용 상태</th><th>관리</th></tr></thead>
        <tbody>{sets.map(set => {
          const inactiveItems = set.items.filter(item => !item.allergen.isActive);
          const editOptions = inactiveItems.length ? [...allergens, ...inactiveItems.map(item => ({
            id: item.allergenId, code: item.allergen.code, name: `${item.allergen.name} (비활성)`
          }))] : allergens;
          return <tr key={set.id}>
            <td>{set.name}</td><td>{set.items.length}개</td>
            <td>{active ? "사용 중" : "비활성"}{inactiveItems.length > 0 && <small> · 비활성 시약 포함</small>}</td>
            <td><div className="table-actions"><SetEditor set={set} allergens={editOptions} />
              <form action={setOrderSetActive}>
                <input name="id" type="hidden" value={set.id} /><input name="active" type="hidden" value={String(!active)} />
                <SubmitButton className={active ? "table-action danger" : "table-action"}>{active ? "비활성화" : "활성화"}</SubmitButton>
              </form>
            </div></td>
          </tr>;
        })}{!sets.length && <tr><td className="table-empty" colSpan={4}>{active ? "사용 중인 세트가 없습니다." : "비활성 세트가 없습니다."}</td></tr>}</tbody>
      </Table>
    </Panel>
  </AppShell>;
}
