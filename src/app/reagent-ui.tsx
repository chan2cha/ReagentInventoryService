import Image from "next/image";
import { redirect } from "next/navigation";
import {
  Boxes,
  Building2,
  Warehouse,
  ClipboardList,
  Layers,
  FileSpreadsheet,
  FlaskConical,
  Gauge,
  History,
  KeyRound,
  LogOut,
  PackageCheck,
  PackagePlus,
  ScrollText,
  RefreshCw,
  ShieldCheck,
  type LucideIcon
} from "lucide-react";
import { logout } from "@/app/logout/actions";
import { requireUser } from "@/lib/auth";
import { can, type Capability } from "@/lib/access";
import { formatKoreaDateTime } from "@/lib/date";
import type { StockMovementLabel } from "@/domain/stock-movement-presentation";
import { ProgressLink } from "./progress-link";
import { formatSidebarBadge, getSidebarData } from "./sidebar-data";
import { SubmitButton } from "./submit-button";
import { SidebarModeControl, SidebarNavLink, SidebarShell } from "./sidebar-shell";
import {
  dashboard,
  findAllergen,
  findClient,
  formatDate,
  lotStatus,
  orders,
  today,
  type LotStatus,
  type OrderOriginLabel,
  type OrderStatus,
  type ShipmentFulfillmentLabel
} from "./reagent-data";

type ShellProps = {
  active: AppRoute;
  title: string;
  description: string;
  action?: string;
  actionHref?: ActionRoute;
  headerActions?: React.ReactNode;
  children: React.ReactNode;
};

type AppRoute = "/" | "/lots" | "/receiving" | "/receivings" | "/orders" | "/order-sets" | "/shipments" | "/replacements" | "/clients" | "/allergens" | "/warehouses" | "/movements" | "/exports" | "/audit" | "/users" | "/account/password" | "/access-denied";
type ActionRoute = AppRoute | "/orders/new";

type NavItem = { href: AppRoute; label: string; icon: LucideIcon; capability?: Capability };

type NavGroup = {
  label: string;
  items: NavItem[];
};

const navGroups: NavGroup[] = [
  { label: "업무 현황", items: [{ href: "/", label: "업무 현황", icon: Gauge }] },
  {
    label: "재고 운영",
    items: [
      { href: "/lots", label: "재고 현황", icon: Boxes },
      { href: "/receivings", label: "입고 관리", icon: PackagePlus },
      { href: "/movements", label: "입출고 이력", icon: History }
    ]
  },
  {
    label: "주문·출고",
    items: [
      { href: "/orders", label: "주문 관리", icon: ClipboardList },
      { href: "/order-sets", label: "세트 등록", icon: Layers, capability: "ORDER_WRITE" },
      { href: "/shipments", label: "출고 처리", icon: PackageCheck },
      { href: "/replacements", label: "사후 관리", icon: RefreshCw, capability: "SHIPMENT_WRITE" }
    ]
  },
  {
    label: "기준 정보",
    items: [
      { href: "/clients", label: "거래처", icon: Building2 },
      { href: "/allergens", label: "시약 관리", icon: FlaskConical },
      { href: "/warehouses", label: "창고 관리", icon: Warehouse }
    ]
  },
  {
    label: "관리·지원",
    items: [
      { href: "/exports", label: "자료 내보내기", icon: FileSpreadsheet, capability: "DATA_EXPORT" },
      { href: "/audit", label: "감사 로그", icon: ScrollText, capability: "AUDIT_READ" },
      { href: "/users", label: "사용자 관리", icon: ShieldCheck, capability: "USER_ADMIN" },
      { href: "/account/password", label: "비밀번호 변경", icon: KeyRound }
    ]
  }
];

const roleLabels = {
  ADMIN: "관리자",
  ORDER_MANAGER: "주문관리",
  SHIPMENT_MANAGER: "출고담당",
  VIEWER: "조회"
};

export async function AppShell({ active, title, description, action, actionHref, headerActions, children }: ShellProps) {
  const user = await requireUser();

  if (user.mustChangePassword && active !== "/account/password") {
    redirect("/account/password" as never);
  }

  const sidebarData = user.mustChangePassword
    ? { pendingShipments: null, replacementCandidates: null }
    : await getSidebarData();
  const pendingShipmentBadge = formatSidebarBadge(sidebarData.pendingShipments);
  const replacementCandidateBadge = formatSidebarBadge(sidebarData.replacementCandidates);

  return (
    <SidebarShell sidebar={
      <aside className="app-sidebar">
        <div className="sidebar-heading">
          <SidebarModeControl className="sidebar-attached-mode-switch" />
          <ProgressLink className="brand-block" href="/" aria-label="신영로파마 시약 재고 관리 시스템" title="업무 현황">
            <Image alt="신영로파마" className="sidebar-brand-full" height={48} priority src="/logo.png" width={177} />
            <Image alt="" className="sidebar-brand-compact" height={36} src="/pwa-icon-192.png" width={36} />
            <span>
              <strong>시약 재고 관리 시스템</strong>
              <small>SHINYOUNG Lofarma</small>
            </span>
          </ProgressLink>
        </div>

        <nav className="side-nav" aria-label="메뉴">
          {navGroups.map((group) => {
            const visibleItems = group.items.filter((item) => !item.capability || can(user.role, item.capability));

            if (visibleItems.length === 0) return null;

            return (
              <section className="nav-group" key={group.label}>
                <h2 className="nav-group-title">{group.label}</h2>
                <div className="nav-group-items">
                  {visibleItems.map((item) => {
                    const Icon = item.icon;
                    return (
                      <SidebarNavLink
                        className={item.href === active ? "active" : ""}
                        href={item.href as never}
                        key={item.href}
                        label={item.label}
                        aria-current={item.href === active ? "page" : undefined}
                      >
                        <span className="nav-mark"><Icon aria-hidden="true" size={17} strokeWidth={2} /></span>
                        <span className="nav-link-label">{item.label}</span>
                        {item.href === "/shipments" && pendingShipmentBadge ? (
                          <em aria-label={`출고 대기 ${sidebarData.pendingShipments}건`} title={`출고 대기 ${sidebarData.pendingShipments}건`}>
                            {pendingShipmentBadge}
                          </em>
                        ) : null}
                        {item.href === "/replacements" && replacementCandidateBadge ? (
                          <em aria-label={`교환 확인 대상 ${sidebarData.replacementCandidates}건`} title={`선제 교환 확인 대상 ${sidebarData.replacementCandidates}건`}>
                            {replacementCandidateBadge}
                          </em>
                        ) : null}
                      </SidebarNavLink>
                    );
                  })}
                </div>
              </section>
            );
          })}
        </nav>

        <div className="sidebar-footer">
          <strong>{user.name}</strong>
          <small>{roleLabels[user.role]}</small>
          <span className="database-status" title="현재 화면 정보를 데이터베이스에서 조회한 시각">
            <i /> 최신 정보 확인 · {formatKoreaDateTime()}
          </span>
          <form action={logout}>
            <SubmitButton className="logout-button" pendingLabel="로그아웃 중...">
              <LogOut aria-hidden="true" size={16} /><span className="sidebar-logout-label">로그아웃</span>
            </SubmitButton>
          </form>
        </div>
      </aside>
    }>

      <main className="app-main">
        <header className="page-header">
          <div>
            <p className="eyebrow">SHINYOUNG LOFARMA · LAB OPERATIONS</p>
            <h1>{title}</h1>
            <p>{description}</p>
          </div>
          {action && actionHref ? (
            <ProgressLink className="primary-button" href={actionHref as never}>{action}</ProgressLink>
          ) : null}
          {action && !actionHref ? <button className="primary-button" type="button">{action}</button> : null}
          {headerActions ? <div className="page-header-actions">{headerActions}</div> : null}
        </header>
        <div className="page-content">{children}</div>
      </main>
    </SidebarShell>
  );
}

export function StatGrid({
  stats = dashboard
}: {
  stats?: {
    todayOrders: number;
    pendingShipments: number;
    todayShipments: number;
    expiringLots: number;
  };
}) {
  const items = [
    ["오늘 주문", stats.todayOrders],
    ["출고 대기", stats.pendingShipments],
    ["오늘 출고", stats.todayShipments],
    ["곧 만료", stats.expiringLots]
  ];

  return (
    <section className="stat-grid" aria-label="업무 요약">
      {items.map(([label, value]) => (
        <article className="stat-tile" key={label}>
          <span>{label}</span>
          <strong>{value}</strong>
        </article>
      ))}
    </section>
  );
}

export function StatusBadge({ status }: { status: LotStatus | OrderStatus | OrderOriginLabel | ShipmentFulfillmentLabel | StockMovementLabel }) {
  const className = {
    정상: "ok",
    품절: "danger",
    "유통기한 임박": "warn",
    "유통기한 만료": "danger",
    접수: "info",
    준비중: "warn",
    출고완료: "ok",
    "정상 출고": "ok",
    "부분 출고": "warn",
    신규주문: "info",
    출고예정: "warn",
    취소: "muted",
    입고: "info",
    출고: "ok",
    조정: "warn",
    폐기: "danger",
    "출고취소/복구": "muted",
    창고이동: "info"
  }[status];

  const label = status === "품절" ? "재고 없음" : status;

  return <span className={`status-badge ${className}`}>{label}</span>;
}

export function Panel({
  title,
  note,
  headerAction,
  children
}: {
  title: string;
  note?: string;
  headerAction?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <section className="panel">
      <div className={`panel-header${headerAction ? " panel-header-with-action" : ""}`}>
        <h2>{title}</h2>
        {note || headerAction ? (
          <div className="panel-header-tools">
            {note ? <span>{note}</span> : null}
            {headerAction}
          </div>
        ) : null}
      </div>
      {children}
    </section>
  );
}

export function Table({ children }: { children: React.ReactNode }) {
  return (
    <div className="table-wrap">
      <table className="data-table">{children}</table>
    </div>
  );
}

export function AllergenName({ id }: { id: number }) {
  const allergen = findAllergen(id);
  return (
    <span className="stacked">
      <strong>{allergen?.name ?? "-"}</strong>
      <small>{allergen?.code ?? "-"}</small>
    </span>
  );
}

export function ClientName({ id }: { id: number }) {
  const client = findClient(id);
  return (
    <span className="stacked">
      <strong>{client?.name ?? "-"}</strong>
      <small>{client?.manager ?? "-"}</small>
    </span>
  );
}

export function OrderStatusSummary() {
  return (
    <div className="split-list">
      {orders.slice(0, 4).map((order) => (
        <div className="split-row" key={order.id}>
          <div>
            <strong>{order.orderNo}</strong>
            <span>{findClient(order.clientId)?.name}</span>
          </div>
          <StatusBadge status={order.status} />
        </div>
      ))}
    </div>
  );
}

export { lotStatus };
