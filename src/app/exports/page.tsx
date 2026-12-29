import { requirePageRole } from "@/lib/auth";
import { AppShell } from "../reagent-ui";
import { ExportCenter } from "./export-center";
import { getWarehouseOptions } from "@/lib/warehouse-data";
import { allowedReports } from "@/lib/report-access";

export const dynamic = "force-dynamic";

export default async function ExportsPage() {
  const [user, warehouses] = await Promise.all([
    requirePageRole(["ADMIN", "ORDER_MANAGER", "SHIPMENT_MANAGER"]),
    getWarehouseOptions(false)
  ]);

  return (
    <AppShell
      active="/exports"
      description="업무별 내역을 조회하고 전체 업무자료와 백업 검증 결과를 확인합니다."
      title="자료 내보내기"
    >
      <ExportCenter warehouses={warehouses} allowed={allowedReports(user.role)} admin={user.role==="ADMIN"} />
    </AppShell>
  );
}
