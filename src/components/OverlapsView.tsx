import { useMemo, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { convertFileSrc } from "@tauri-apps/api/core";
import { t } from "../i18n";
import type { LibraryModDto, OverlapGroup } from "../types/ipc";
import { Thumb } from "./Thumb";
import { TabIndicator } from "./ui/TabIndicator";
import { Button } from "./ui/button";
import { cn } from "../lib/utils";

export type LibraryPane = "mods" | "overlaps";
const PANES: LibraryPane[] = ["mods", "overlaps"];
const SHOWN_NAMES = 2;

export const libTabId = (pane: LibraryPane) => `lib-tab-${pane}`;
export const LIB_PANEL_ID = "lib-panel";

function countLabel(count: number, oneKey: string, manyKey: string) {
  return count === 1 ? t(oneKey) : t(manyKey, { count });
}

const unique = (items: string[]) => Array.from(new Set(items));
const introClass = "max-w-[60ch] text-(length:--text-sm) text-muted-foreground";

export function LibraryTabs({
  pane,
  onSelect,
  overlapCount,
}: {
  pane: LibraryPane;
  onSelect: (pane: LibraryPane) => void;
  overlapCount: number;
}) {
  const handleKey = (e: ReactKeyboardEvent) => {
    const i = PANES.indexOf(pane);
    const moves: Record<string, number> = { ArrowRight: i + 1, ArrowLeft: i - 1 + PANES.length, Home: 0, End: PANES.length - 1 };
    if (!(e.key in moves)) return;
    const next = PANES[moves[e.key] % PANES.length];
    e.preventDefault();
    onSelect(next);
    document.getElementById(libTabId(next))?.focus();
  };

  return (
    <div className="flex gap-1 border-b border-border bg-background px-(--space-4)" role="tablist" aria-label={t("library.viewsLabel")} onKeyDown={handleKey}>
      {PANES.map((p) => {
        const label = t(p === "mods" ? "library.tabMods" : "library.tabOverlaps");
        return (
          <button
            key={p}
            id={libTabId(p)}
            type="button"
            role="tab"
            className="relative inline-flex min-h-(--control-lg) items-center gap-(--space-2) px-3.5 text-(length:--text-md) font-medium text-muted-foreground [transition:color_var(--dur)_var(--ease)] hover:text-foreground focus-visible:-outline-offset-2 aria-selected:font-semibold aria-selected:text-foreground"
            aria-selected={pane === p}
            aria-controls={LIB_PANEL_ID}
            tabIndex={pane === p ? 0 : -1}
            onClick={() => onSelect(p)}
          >
            <span className="tab-label" data-text={label}>
              {label}
            </span>
            {p === "overlaps" && overlapCount > 0 && (
              <span
                className="tab-badge is-warn tabular"
                aria-label={countLabel(overlapCount, "library.overlapsBadgeOne", "library.overlapsBadge")}
              >
                {overlapCount}
              </span>
            )}
            {pane === p && <TabIndicator layoutId="library-subtab-ind" />}
          </button>
        );
      })}
    </div>
  );
}

interface OverlapsViewProps {
  groups: OverlapGroup[];
  mods: LibraryModDto[];
  busyModId: string | null;
  onLoadFirst: (modId: string, groupModIds: string[]) => void;
  onSetOk: (key: string, ok: boolean) => void;
}

export function OverlapsView({ groups, mods, busyModId, onLoadFirst, onSetOk }: OverlapsViewProps) {
  const [showFine, setShowFine] = useState(false);
  const byId = useMemo(() => new Map(mods.map((m) => [m.id, m])), [mods]);
  const fineCount = groups.filter((g) => g.ok).length;
  const visible = showFine ? groups : groups.filter((g) => !g.ok);

  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto grid w-[min(58rem,100%)] gap-(--space-4) p-(--space-5)">
        <header className="flex flex-wrap items-center justify-between gap-(--space-3)">
          <h2 className="text-(length:--text-lg) text-foreground">
            {groups.length === 0
              ? t("overlaps.titleNone")
              : countLabel(groups.length, "overlaps.titleOne", "overlaps.title")}
          </h2>
          {fineCount > 0 && (
            <div className="flex items-center gap-(--space-3)">
              <span className="count-pill tabular">{t("overlaps.fineCount", { count: fineCount })}</span>
              <label className="flex min-h-(--row-sm) cursor-pointer items-center gap-(--space-3) text-(length:--text-sm)">
                <input type="checkbox" className="size-4 cursor-pointer accent-primary" checked={showFine} onChange={(e) => setShowFine(e.target.checked)} />
                {t("overlaps.showFine")}
              </label>
            </div>
          )}
        </header>

        {groups.length === 0 ? (
          <p className={introClass}>{t("overlaps.emptyBody")}</p>
        ) : (
          <>
            <p className={introClass}>{t("overlaps.intro")}</p>
            <details className="cx-hashes ov-how">
              <summary>{t("overlaps.howTitle")}</summary>
              <div className="grid max-w-[60ch] gap-(--space-2) py-(--space-2)">
                <p>{t("overlaps.howBody")}</p>
                <p>{t("overlaps.howAssumption")}</p>
              </div>
            </details>
            <ul className="grid gap-(--space-3)">
              {visible.map((g) => (
                <OverlapCard
                  key={g.key}
                  group={g}
                  byId={byId}
                  busyModId={busyModId}
                  onLoadFirst={onLoadFirst}
                  onSetOk={onSetOk}
                />
              ))}
            </ul>
          </>
        )}
      </div>
    </div>
  );
}

function OverlapCard({
  group,
  byId,
  busyModId,
  onLoadFirst,
  onSetOk,
}: {
  group: OverlapGroup;
  byId: Map<string, LibraryModDto>;
  busyModId: string | null;
  onLoadFirst: (modId: string, groupModIds: string[]) => void;
  onSetOk: (key: string, ok: boolean) => void;
}) {
  const uses = group.entries.flatMap((e) => e.uses);
  const names = unique(uses.flatMap((u) => u.sections));
  const files = unique(uses.flatMap((u) => u.files));
  const ranked = [...group.mods].sort((a, b) => a.rank - b.rank);
  const ids = group.mods.map((m) => m.id);

  return (
    <li
      className={cn(
        "min-w-0 rounded-lg border border-border bg-card shadow-(--edge) [transition:opacity_var(--dur)_var(--ease)]",
        group.ok && "opacity-60 focus-within:opacity-90 hover:opacity-90",
      )}
    >
      <div className="flex items-start justify-between gap-(--space-3) border-b border-border px-(--space-4) py-(--space-3)">
        <div className="grid min-w-0 gap-0.5">
          <h3 className="text-(length:--text-md) text-foreground">{t("overlaps.cardTitle", { count: group.mods.length })}</h3>
          <p className="font-mono text-(length:--text-xs) tracking-[0] text-(color:--subtle-foreground) tabular-nums wrap-anywhere">
            {names.slice(0, SHOWN_NAMES).join(", ")}
            {names.length > SHOWN_NAMES && (
              <span className="font-sans"> {t("overlaps.more", { count: names.length - SHOWN_NAMES })}</span>
            )}
          </p>
        </div>
        <button
          type="button"
          className="mini-btn ov-fine-btn"
          aria-pressed={group.ok}
          onClick={() => onSetOk(group.key, !group.ok)}
        >
          {group.ok && (
            <svg className="icon" viewBox="0 0 20 20" aria-hidden="true">
              <path d="m4 10.5 4 4 8-9" fill="none" stroke="currentColor" strokeWidth="2" />
            </svg>
          )}
          {t("overlaps.markFine")}
        </button>
      </div>

      <ol className="grid gap-0.5 p-(--space-2)">
        {ranked.map((m) => {
          const mod = byId.get(m.id);
          const name = mod?.meta?.title || mod?.display_name || m.id;
          const busy = busyModId === m.id;
          return (
            <li
              key={m.id}
              className={cn(
                "grid min-h-[3.125rem] grid-cols-[1.5rem_2.75rem_minmax(0,1fr)_auto] items-center gap-(--space-3) rounded-md px-2 py-1",
                m.wins ? "bg-[oklch(1_0_0/0.045)]" : "bg-[oklch(1_0_0/0.02)]",
              )}
            >
              <span
                className={cn(
                  "text-center font-mono text-(length:--text-xs) font-medium tabular-nums",
                  m.wins ? "text-foreground" : "text-(color:--subtle-foreground)",
                )}
              >{m.rank}</span>
              <Thumb
                src={mod?.preview_path ? convertFileSrc(mod.preview_path) : null}
                alt=""
                className="w-11 rounded-sm [--thumb-ratio:4/3]"
              />
              <span className="grid min-w-0 leading-[1.3]">
                <span className="truncate font-medium text-foreground">{name}</span>
                <span className={cn("text-(length:--text-xs)", m.wins ? "text-success" : "text-(color:--subtle-foreground)")}>
                  {m.wins ? t("overlaps.usedInGame") : t("overlaps.usingCopy", { rank: 1 })}
                </span>
              </span>
              {!m.wins && (
                <Button
                  variant="outline"
                  size="sm"
                  aria-label={t("overlaps.loadFirstLabel", { name })}
                  aria-busy={busy || undefined}
                  disabled={busyModId !== null}
                  onClick={() => onLoadFirst(m.id, ids)}
                >
                  {busy && <span className="cx-spin" aria-hidden="true" />}
                  {t("overlaps.loadFirst")}
                </Button>
              )}
            </li>
          );
        })}
      </ol>

      <details className="cx-hashes ov-files border-t border-border px-(--space-4) pt-(--space-1) pb-(--space-2)">
        <summary>
          {files.length > 0
            ? countLabel(files.length, "overlaps.filesOne", "overlaps.files")
            : countLabel(group.count, "overlaps.hashesOne", "overlaps.hashes")}
        </summary>
        <ul className="grid gap-(--space-2) py-(--space-2)">
          {group.entries.map((e) => (
            <li key={e.hash} className="grid min-w-0 gap-(--space-1) rounded-sm border border-border bg-background p-(--space-2)">
              <span className="font-mono text-(length:--text-xs) font-medium tracking-[0] text-warning tabular-nums">{e.hash}</span>
              {e.uses.map((u, i) => (
                <div key={group.mods[i].id} className="grid grid-cols-[2rem_minmax(0,1fr)_minmax(0,1fr)] gap-(--space-2) text-(length:--text-xs) text-muted-foreground *:min-w-0 *:wrap-anywhere">
                  <span className="tabular-nums">#{group.mods[i].rank}</span>
                  <span className="mono-cell">{u.sections.join(", ")}</span>
                  <span className="mono-cell text-foreground">
                    {u.files.length > 0 ? u.files.join(", ") : t("overlaps.shaderOnly")}
                  </span>
                </div>
              ))}
            </li>
          ))}
        </ul>
      </details>
    </li>
  );
}
