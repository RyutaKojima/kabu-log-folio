"use client";

import { getExternalStockLinks } from "@/lib/external-links";
import type { Market } from "@/lib/types";

interface ExternalStockLinksProps {
  symbol: string;
  name: string;
  market: Market;
  compact?: boolean;
}

export function ExternalStockLinks({
  symbol,
  name,
  market,
  compact = false,
}: ExternalStockLinksProps) {
  const links = getExternalStockLinks({ symbol, name, market });
  if (links.length === 0) return null;

  const chipList = (
    <div className="flex flex-wrap gap-1.5">
      {links.map((link) => (
        <a
          key={link.id}
          href={link.url}
          target="_blank"
          rel="noopener noreferrer"
          title={link.description}
          className="inline-flex items-center gap-1.5 rounded-lg border border-hairline bg-card px-2.5 py-1.5 text-[11px] font-medium text-ink transition-colors hover:border-brand/50 hover:bg-brand-soft/40 hover:text-brand"
        >
          <span>{link.label}</span>
          <span className="rounded bg-subtle px-1 py-0.5 text-[10px] font-semibold text-ink-secondary">
            {link.badge}
          </span>
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth={2}
            strokeLinecap="round"
            strokeLinejoin="round"
            className="h-3 w-3 shrink-0 text-ink-muted"
            aria-hidden="true"
          >
            <path d="M15 3h6v6" />
            <path d="M10 14 21 3" />
            <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" />
          </svg>
        </a>
      ))}
    </div>
  );

  if (compact) {
    return (
      <div className="mt-3 border-t border-hairline pt-3">
        <div className="mb-1.5 text-[11px] font-semibold text-ink-muted">
          外部サイトで確認
        </div>
        {chipList}
      </div>
    );
  }

  return (
    <div className="mt-4 rounded-xl border border-hairline bg-canvas/60 p-3.5 text-xs">
      <div className="mb-2 flex items-center justify-between gap-2">
        <h3 className="font-semibold text-ink-secondary">
          外部サイトで確認（四季報・優待・銘柄評価など）
        </h3>
        <span className="text-[10px] text-ink-muted">別タブで開く</span>
      </div>
      {chipList}
    </div>
  );
}
