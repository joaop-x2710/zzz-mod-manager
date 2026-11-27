import { useMemo, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { convertFileSrc } from "@tauri-apps/api/core";
import { t } from "../i18n";
import type { LibraryModDto, OverlapGroup } from "../types/ipc";
import { Thumb } from "./Thumb";
import { TabIndicator } from "./ui/TabIndicator";

export type LibraryPane = "mods" | "overlaps";
const PANES: LibraryPane[] = ["mods", "overlaps"];
const SHOWN_NAMES = 2;

export const libTabId = (pane: LibraryPane) => `lib-tab-${pane}`;
export const LIB_PANEL_ID = "lib-panel";

function countLabel(count: number, oneKey: string, manyKey: string) {
  return count === 1 ? t(oneKey) : t(manyKey, { count });
}

const unique = (items: string[]) => Array.from(new Set(items));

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
    <div className="lib-tabs" role="tablist" aria-label={t("library.viewsLabel")} onKeyDown={handleKey}>
      {PANES.map((p) => {
        const label = t(p === "mods" ? "library.tabMods" : "library.tabOverlaps");
        return (
          <button
            key={p}
            id={libTabId(p)}
            type="button"
            role="tab"
            className="tab-btn"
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
    <div className="ov-scroll">
      <div className="ov-page">
        <header className="ov-head">
          <h2 className="ov-title">
            {groups.length === 0
              ? t("overlaps.titleNone")
              : countLabel(groups.length, "overlaps.titleOne", "overlaps.title")}
          </h2>
          {fineCount > 0 && (
            <div className="ov-head-tools">
              <span className="count-pill tabular">{t("overlaps.fineCount", { count: fineCount })}</span>
              <label className="checkbox-row">
                <input type="checkbox" checked={showFine} onChange={(e) => setShowFine(e.target.checked)} />
                {t("overlaps.showFine")}
              </label>
            </div>
          )}
        </header>

        {groups.length === 0 ? (
          <p className="ov-intro">{t("overlaps.emptyBody")}</p>
        ) : (
          <>
            <p className="ov-intro">{t("overlaps.intro")}</p>
            <details className="cx-hashes ov-how">
              <summary>{t("overlaps.howTitle")}</summary>
              <div className="ov-how-body">
                <p>{t("overlaps.howBody")}</p>
                <p>{t("overlaps.howAssumption")}</p>
              </div>
            </details>
            <ul className="ov-list">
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
    <li className={`ov-card${group.ok ? " is-fine" : ""}`}>
      <div className="ov-card-head">
        <div className="ov-card-text">
          <h3 className="ov-card-title">{t("overlaps.cardTitle", { count: group.mods.length })}</h3>
          <p className="ov-names mono-cell">
            {names.slice(0, SHOWN_NAMES).join(", ")}
            {names.length > SHOWN_NAMES && (
              <span className="ov-more"> {t("overlaps.more", { count: names.length - SHOWN_NAMES })}</span>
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

      <ol className="ov-mods">
        {ranked.map((m) => {
          const mod = byId.get(m.id);
          const name = mod?.meta?.title || mod?.display_name || m.id;
          const busy = busyModId === m.id;
          return (
            <li key={m.id} className={`ov-mod${m.wins ? " is-winner" : ""}`}>
              <span className="ov-rank tabular">{m.rank}</span>
              <Thumb
                src={mod?.preview_path ? convertFileSrc(mod.preview_path) : null}
                alt=""
                className="ov-thumb"
              />
              <span className="ov-mod-text">
                <span className="ov-mod-name">{name}</span>
                <span className="ov-status">
                  {m.wins ? t("overlaps.usedInGame") : t("overlaps.usingCopy", { rank: 1 })}
                </span>
              </span>
              {!m.wins && (
                <button
                  type="button"
                  className="action-btn btn-sm"
                  aria-label={t("overlaps.loadFirstLabel", { name })}
                  aria-busy={busy || undefined}
                  disabled={busyModId !== null}
                  onClick={() => onLoadFirst(m.id, ids)}
                >
                  {busy && <span className="cx-spin" aria-hidden="true" />}
                  {t("overlaps.loadFirst")}
                </button>
              )}
            </li>
          );
        })}
      </ol>

      <details className="cx-hashes ov-files">
        <summary>
          {files.length > 0
            ? countLabel(files.length, "overlaps.filesOne", "overlaps.files")
            : countLabel(group.count, "overlaps.hashesOne", "overlaps.hashes")}
        </summary>
        <ul className="ov-entries">
          {group.entries.map((e) => (
            <li key={e.hash} className="ov-entry">
              <span className="ov-hash mono-cell">{e.hash}</span>
              {e.uses.map((u, i) => (
                <div key={group.mods[i].id} className="ov-use">
                  <span className="ov-use-rank tabular">#{group.mods[i].rank}</span>
                  <span className="mono-cell">{u.sections.join(", ")}</span>
                  <span className="mono-cell ov-use-files">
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
