"use client";

import { PanelLeftClose, PanelLeftDashed, PanelLeftOpen } from "lucide-react";
import { useEffect, useState, useSyncExternalStore, type ComponentProps } from "react";
import { createPortal } from "react-dom";
import { ProgressLink } from "./progress-link";

type SidebarMode = "expanded" | "compact" | "collapsed";
type SidebarSnapshot = SidebarMode | "auto";

const preferenceKey = "reagent-sidebar-mode";
const preferenceEvent = "reagent-sidebar-mode-change";
const mobileBreakpoint = "(max-width: 700px)";
const compactBreakpoint = "(max-width: 1100px)";
const modes = [
  { value: "expanded", title: "사이드바 전체 펼치기", icon: PanelLeftOpen },
  { value: "compact", title: "사이드바 간략 보기", icon: PanelLeftDashed },
  { value: "collapsed", title: "사이드바 모두 접기", icon: PanelLeftClose }
] as const;

let temporaryPreference: SidebarMode | undefined;

function getSidebarMode(): SidebarSnapshot {
  if (temporaryPreference) return temporaryPreference;
  try {
    const stored = window.localStorage.getItem(preferenceKey);
    if (stored === "expanded" || stored === "compact" || stored === "collapsed") return stored;
  } catch {
    // The view remains usable when browser storage is disabled.
  }
  if (window.matchMedia(mobileBreakpoint).matches) return "collapsed";
  return window.matchMedia(compactBreakpoint).matches ? "compact" : "expanded";
}

function subscribe(callback: () => void) {
  const mobile = window.matchMedia(mobileBreakpoint);
  const compact = window.matchMedia(compactBreakpoint);
  mobile.addEventListener("change", callback);
  compact.addEventListener("change", callback);
  window.addEventListener("storage", callback);
  window.addEventListener(preferenceEvent, callback);
  return () => {
    mobile.removeEventListener("change", callback);
    compact.removeEventListener("change", callback);
    window.removeEventListener("storage", callback);
    window.removeEventListener(preferenceEvent, callback);
  };
}

function selectSidebarMode(mode: SidebarMode) {
  try {
    window.localStorage.setItem(preferenceKey, mode);
    temporaryPreference = undefined;
  } catch {
    temporaryPreference = mode;
  }
  window.dispatchEvent(new Event(preferenceEvent));
}

function useSidebarMode() {
  return useSyncExternalStore(subscribe, getSidebarMode, () => "auto" as const);
}

export function SidebarModeControl({ className }: { className?: string }) {
  const mode = useSidebarMode();
  return <div className={["sidebar-mode-switch", className].filter(Boolean).join(" ")} role="group" aria-label="사이드바 보기 설정">
    {modes.map(({ value, title, icon: Icon }) => <button
      aria-label={title}
      aria-pressed={mode === value}
      key={value}
      onClick={() => selectSidebarMode(value)}
      title={title}
      type="button"
    >
      <Icon aria-hidden="true" size={16} />
    </button>)}
  </div>;
}

export function SidebarNavLink({ label, children, ...props }: ComponentProps<typeof ProgressLink> & { label: string }) {
  const mode = useSidebarMode();
  const [position, setPosition] = useState<{ left: number; top: number } | null>(null);

  function showTooltip(link: HTMLAnchorElement) {
    if (mode !== "compact") return;
    const bounds = link.getBoundingClientRect();
    setPosition({ left: bounds.right + 8, top: bounds.top + bounds.height / 2 });
  }

  useEffect(() => {
    if (!position) return;
    const hide = () => setPosition(null);
    window.addEventListener("scroll", hide, true);
    window.addEventListener("resize", hide);
    return () => {
      window.removeEventListener("scroll", hide, true);
      window.removeEventListener("resize", hide);
    };
  }, [position]);

  return <>
    <ProgressLink
      {...props}
      title={mode === "compact" ? undefined : label}
      onPointerEnter={(event) => { if (event.pointerType !== "touch") showTooltip(event.currentTarget); }}
      onPointerLeave={() => setPosition(null)}
      onFocus={(event) => showTooltip(event.currentTarget)}
      onBlur={() => setPosition(null)}
      onClick={() => setPosition(null)}
    >
      {children}
    </ProgressLink>
    {mode === "compact" && position ? createPortal(
      <span aria-hidden="true" className="sidebar-nav-tooltip" style={position}>{label}</span>,
      document.body
    ) : null}
  </>;
}

export function SidebarShell({ sidebar, children }: { sidebar: React.ReactNode; children: React.ReactNode }) {
  const mode = useSidebarMode();
  return <div className="app-shell" data-sidebar-mode={mode} onKeyDown={(event) => {
    if (event.key === "Escape" && mode === "expanded" && window.matchMedia(mobileBreakpoint).matches && !event.defaultPrevented) {
      selectSidebarMode("collapsed");
    }
  }} onClick={(event) => {
    // A menu selection dismisses the narrow-screen drawer so the work area is visible.
    if (mode === "expanded" && window.matchMedia(mobileBreakpoint).matches && event.target instanceof Element && event.target.closest(".side-nav a, .brand-block")) {
      selectSidebarMode("collapsed");
    }
  }}>
    {sidebar}
    {mode === "expanded" ? <button aria-label="사이드바 닫기" className="sidebar-backdrop" onClick={() => selectSidebarMode("collapsed")} type="button" /> : null}
    {children}
  </div>;
}
