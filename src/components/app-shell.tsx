"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState, type ReactNode } from "react";
import { usePortfolio } from "@/lib/portfolio-context";

interface NavItem {
  href: string;
  label: string;
  shortLabel: string;
  id: string;
  icon: (active: boolean) => ReactNode;
}

const NAV_ITEMS: NavItem[] = [
  {
    href: "/",
    label: "保有銘柄一覧",
    shortLabel: "保有銘柄",
    id: "nav-holdings",
    icon: (active) => (
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth={active ? 2.1 : 1.75}
        strokeLinecap="round"
        strokeLinejoin="round"
        className="h-5 w-5"
        aria-hidden="true"
      >
        <path d="M21.21 15.89A10 10 0 1 1 8 2.83" />
        <path d="M22 12A10 10 0 0 0 12 2v10z" />
      </svg>
    ),
  },
  {
    href: "/trades",
    label: "売買記録",
    shortLabel: "売買記録",
    id: "nav-trades",
    icon: (active) => (
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth={active ? 2.1 : 1.75}
        strokeLinecap="round"
        strokeLinejoin="round"
        className="h-5 w-5"
        aria-hidden="true"
      >
        <path d="M8 6h13" />
        <path d="M8 12h13" />
        <path d="M8 18h13" />
        <path d="M3 6h.01" />
        <path d="M3 12h.01" />
        <path d="M3 18h.01" />
      </svg>
    ),
  },
  {
    href: "/import",
    label: "CSVインポート",
    shortLabel: "インポート",
    id: "nav-import",
    icon: (active) => (
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth={active ? 2.1 : 1.75}
        strokeLinecap="round"
        strokeLinejoin="round"
        className="h-5 w-5"
        aria-hidden="true"
      >
        <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
        <polyline points="17 8 12 3 7 8" />
        <line x1="12" y1="3" x2="12" y2="15" />
      </svg>
    ),
  },
];

export function AppShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const { holdings, trades, usdJpyRate, resetDemoData } = usePortfolio();
  const [justReset, setJustReset] = useState(false);

  const handleReset = () => {
    resetDemoData();
    setJustReset(true);
    window.setTimeout(() => setJustReset(false), 1800);
  };

  const getBadgeCount = (href: string): number | null => {
    if (href === "/") return holdings.length;
    if (href === "/trades") return trades.length;
    return null;
  };

  return (
    <div className="flex min-h-screen flex-col bg-canvas text-ink md:flex-row">
      {/* Desktop Sidebar */}
      <aside className="hidden md:sticky md:top-0 md:flex md:h-screen md:w-64 md:shrink-0 md:flex-col md:border-r md:border-hairline md:bg-card">
        <div className="flex h-16 items-center gap-2.5 border-b border-hairline px-5">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-brand text-xs font-bold tracking-tight text-white">
            KL
          </div>
          <div className="min-w-0">
            <div className="truncate text-sm font-bold tracking-tight text-ink">
              Kabu Log Folio
            </div>
            <div className="text-[11px] text-ink-muted">
              株式ポートフォリオ管理
            </div>
          </div>
        </div>

        <nav
          aria-label="メインメニュー"
          className="flex-1 space-y-1 px-3 py-4"
        >
          {NAV_ITEMS.map((item) => {
            const active =
              item.href === "/"
                ? pathname === "/"
                : pathname.startsWith(item.href);
            const count = getBadgeCount(item.href);
            return (
              <Link
                key={item.href}
                id={`desktop-${item.id}`}
                href={item.href}
                aria-current={active ? "page" : undefined}
                className={`flex items-center justify-between rounded-lg px-3 py-2.5 text-sm font-medium transition-colors ${
                  active
                    ? "bg-brand-soft text-brand font-semibold"
                    : "text-ink-secondary hover:bg-subtle hover:text-ink"
                }`}
              >
                <span className="flex items-center gap-3">
                  <span className={active ? "text-brand" : "text-ink-muted"}>
                    {item.icon(active)}
                  </span>
                  <span>{item.label}</span>
                </span>
                {count !== null && (
                  <span
                    className={`tabular-nums rounded-md px-1.5 py-0.5 text-xs ${
                      active
                        ? "bg-white text-brand shadow-2xs"
                        : "bg-subtle text-ink-muted"
                    }`}
                  >
                    {count}
                  </span>
                )}
              </Link>
            );
          })}
        </nav>

        <div className="border-t border-hairline p-4">
          <div className="rounded-lg bg-subtle/80 p-3 text-xs">
            <div className="flex items-center justify-between text-ink-secondary">
              <span>参考レート</span>
              <span className="tabular-nums font-semibold text-ink">
                1 USD = ¥{usdJpyRate.toFixed(2)}
              </span>
            </div>
            <div className="mt-2 flex items-center justify-between border-t border-hairline pt-2 text-[11px] text-ink-muted">
              <span>画面POC（ブラウザ保存）</span>
              <button
                type="button"
                id="desktop-reset-poc"
                onClick={handleReset}
                className="font-medium text-brand underline-offset-2 hover:underline"
              >
                {justReset ? "復元済" : "初期化"}
              </button>
            </div>
          </div>
        </div>
      </aside>

      {/* Mobile Top Header */}
      <header className="sticky top-0 z-30 flex h-14 items-center justify-between border-b border-hairline bg-card/95 px-4 backdrop-blur md:hidden">
        <Link href="/" className="flex items-center gap-2">
          <span className="flex h-7 w-7 items-center justify-center rounded-md bg-brand text-[11px] font-bold text-white">
            KL
          </span>
          <span className="text-sm font-bold tracking-tight text-ink">
            Kabu Log Folio
          </span>
        </Link>
        <div className="flex items-center gap-2.5 text-xs">
          <span className="tabular-nums rounded-md bg-subtle px-2 py-1 font-medium text-ink-secondary">
            $1=¥{usdJpyRate.toFixed(1)}
          </span>
          <button
            type="button"
            id="mobile-reset-poc"
            onClick={handleReset}
            className="rounded-md border border-hairline bg-card px-2 py-1 font-medium text-ink-secondary active:bg-subtle"
          >
            {justReset ? "復元済" : "初期化"}
          </button>
        </div>
      </header>

      {/* Main Content */}
      <div className="flex min-w-0 flex-1 flex-col">
        <main className="mx-auto w-full max-w-6xl flex-1 px-4 pt-5 pb-24 sm:px-6 md:px-8 md:py-8">
          {children}
        </main>
      </div>

      {/* Mobile Bottom Navigation */}
      <nav
        aria-label="モバイルメニュー"
        className="pb-safe fixed inset-x-0 bottom-0 z-30 border-t border-hairline bg-card/95 backdrop-blur md:hidden"
      >
        <div className="grid h-16 grid-cols-3">
          {NAV_ITEMS.map((item) => {
            const active =
              item.href === "/"
                ? pathname === "/"
                : pathname.startsWith(item.href);
            return (
              <Link
                key={item.href}
                id={`mobile-${item.id}`}
                href={item.href}
                aria-current={active ? "page" : undefined}
                className={`relative flex flex-col items-center justify-center gap-1 text-[11px] font-medium transition-colors ${
                  active ? "text-brand font-semibold" : "text-ink-muted"
                }`}
              >
                {active && (
                  <span
                    className="absolute top-0 h-0.5 w-10 rounded-b-full bg-brand"
                    aria-hidden="true"
                  />
                )}
                {item.icon(active)}
                <span>{item.shortLabel}</span>
              </Link>
            );
          })}
        </div>
      </nav>
    </div>
  );
}
