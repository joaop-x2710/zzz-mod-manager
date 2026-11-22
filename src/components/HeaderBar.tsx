import { useEffect, useRef } from "react";
import { t } from "../i18n";
import { KNOWN_RATINGS, type ContentMode } from "../contentMode";
import type { DownloadProgress } from "../types/ipc";
import { DownloadsMenu } from "./DownloadsMenu";

export type AppTab = "library" | "browse" | "settings";

const TABS: AppTab[] = ["library", "browse", "settings"];
const MODES: ContentMode[] = ["show", "blur", "hide"];

interface HeaderBarProps {
  activeTab: AppTab;
  onSelectTab: (tab: AppTab) => void;
  onCheckUpdates: () => void;
  checkingUpdates: boolean;
  onImportArchives: () => void;
  onOpenModsFolder: () => void;
  modsDirExists: boolean;
  updateCount: number;
  contentMode: ContentMode;
  onChangeContentMode: (mode: ContentMode) => void;
  ratingOff: Set<string>;
  ratingLabels: Record<string, string>;
  onToggleRating: (code: string, checked: boolean) => void;
  jobs: DownloadProgress[];
  importErrors: Map<number, string>;
  downloadPing: number;
  onCancelJob: (jobId: number) => void;
  onDismissJob: (jobId: number) => void;
  onClearFinished: () => void;
  onGoBrowse: () => void;
}

export function HeaderBar({
  activeTab,
  onSelectTab,
  onCheckUpdates,
  checkingUpdates,
  onImportArchives,
  onOpenModsFolder,
  modsDirExists,
  updateCount,
  contentMode,
  onChangeContentMode,
  ratingOff,
  ratingLabels,
  onToggleRating,
  jobs,
  importErrors,
  downloadPing,
  onCancelJob,
  onDismissJob,
  onClearFinished,
  onGoBrowse,
}: HeaderBarProps) {
  const headerRef = useRef<HTMLElement>(null);

  // Popovers sit under the topbar even when it wraps to two lines.
  useEffect(() => {
    const el = headerRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() =>
      document.documentElement.style.setProperty(
        "--topbar-bottom",
        `${el.getBoundingClientRect().bottom}px`,
      ),
    );
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const updatesLabel = checkingUpdates ? t("action.checkingUpdates") : t("action.checkUpdates");

  return (
    <header ref={headerRef} className="topbar">
      <nav className="tabs" aria-label={t("nav.label")}>
        {TABS.map((tab) => (
          <button
            key={tab}
            type="button"
            className="tab-btn"
            aria-current={activeTab === tab ? "page" : undefined}
            onClick={() => onSelectTab(tab)}
          >
            {t(`nav.${tab}`)}
            {tab === "library" && updateCount > 0 && (
              <span
                className="tab-badge tabular"
                aria-label={t("header.updatesBadge", { count: updateCount })}
              >
                {updateCount}
              </span>
            )}
          </button>
        ))}
      </nav>

      <div className="actions">
        <button
          type="button"
          className="btn"
          onClick={onCheckUpdates}
          disabled={checkingUpdates || !modsDirExists}
          aria-label={updatesLabel}
        >
          <span className="label-full">{updatesLabel}</span>
          <span className="label-short">{t("action.checkUpdatesShort")}</span>
        </button>
        <button
          type="button"
          className="btn"
          onClick={onOpenModsFolder}
          disabled={!modsDirExists}
          aria-label={t("action.modsFolder")}
        >
          <span className="label-full">{t("action.modsFolder")}</span>
          <span className="label-short">{t("action.modsFolderShort")}</span>
        </button>
        <button
          type="button"
          className="btn btn-accent"
          onClick={onImportArchives}
          disabled={!modsDirExists}
        >
          {t("action.import")}
        </button>

        <button type="button" className="btn cf-btn" popoverTarget="content-filter-panel">
          <svg className="icon" viewBox="0 0 20 20" aria-hidden="true">
            <path
              d="M1.5 10S5 4 10 4s8.5 6 8.5 6S15 16 10 16 1.5 10 1.5 10Z"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.6"
            />
            <circle cx="10" cy="10" r="2.5" fill="currentColor" />
          </svg>
          {t("content.filter")}
          {contentMode !== "show" && <span className="cf-dot" aria-hidden="true" />}
        </button>

        <DownloadsMenu
          jobs={jobs}
          importErrors={importErrors}
          ping={downloadPing}
          onCancelJob={onCancelJob}
          onDismissJob={onDismissJob}
          onClearFinished={onClearFinished}
          onGoBrowse={onGoBrowse}
        />
      </div>

      <div id="content-filter-panel" className="pop" popover="auto" aria-label={t("content.filter")}>
        <div className="pop-head">
          <h2>{t("content.filter")}</h2>
        </div>
        <div className="cf-body">
          <fieldset>
            <legend className="visually-hidden">{t("content.filter")}</legend>
            <div className="segmented">
              {MODES.map((mode) => (
                <label key={mode}>
                  <input
                    type="radio"
                    name="content-mode"
                    value={mode}
                    checked={contentMode === mode}
                    onChange={() => onChangeContentMode(mode)}
                  />
                  {t(`content.mode.${mode}`)}
                </label>
              ))}
            </div>
          </fieldset>
          <fieldset className="cf-ratings">
            <legend>{t("content.categories")}</legend>
            {[...Object.entries(KNOWN_RATINGS), ...Object.entries(ratingLabels).filter(([code]) => !(code in KNOWN_RATINGS))].map(
              ([code, label]) => (
                <label key={code} className="checkbox-row">
                  <input
                    type="checkbox"
                    checked={!ratingOff.has(code)}
                    disabled={contentMode === "show"}
                    onChange={(e) => onToggleRating(code, e.target.checked)}
                  />
                  {label}
                </label>
              ),
            )}
          </fieldset>
          <p className="cf-note">{t("content.uncheckedShown")}</p>
          <p className="cf-note">{t("content.alwaysShown")}</p>
        </div>
      </div>
    </header>
  );
}
