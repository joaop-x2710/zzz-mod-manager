import { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { t } from "../i18n";
import { KNOWN_RATINGS, type ContentMode } from "../contentMode";
import type { DownloadProgress, ZzmiStatus } from "../types/ipc";
import { DownloadsMenu } from "./DownloadsMenu";
import { TabIndicator } from "./ui/TabIndicator";
import { Button } from "./ui/button";
import { Popover, PopoverContent, PopoverHeader, PopoverTopbarAnchor, PopoverTrigger } from "./ui/popover";

export type AppTab = "library" | "browse" | "settings";

const TABS: AppTab[] = ["library", "browse", "settings"];
const MODES: ContentMode[] = ["show", "blur", "hide", "only"];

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
  zzmiStatus: ZzmiStatus;
  canLaunchGame: boolean;
  launchingGame: boolean;
  onLaunchGame: () => void;
  onSetupZzmi: () => void;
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
  zzmiStatus,
  canLaunchGame,
  launchingGame,
  onLaunchGame,
  onSetupZzmi,
}: HeaderBarProps) {
  const headerRef = useRef<HTMLElement>(null);
  const reduceMotion = useReducedMotion();
  const swap = reduceMotion
    ? { initial: { opacity: 0 }, animate: { opacity: 1 }, exit: { opacity: 0 } }
    : {
        initial: { opacity: 0, filter: "blur(4px)", scale: 0.96 },
        animate: { opacity: 1, filter: "blur(0px)", scale: 1 },
        exit: { opacity: 0, filter: "blur(4px)", scale: 0.96 },
      };
  const [filterOpen, setFilterOpen] = useState(false);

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

  // The downloads panel auto opens at the same spot, so it replaces this one like a native auto popover did.
  useEffect(() => {
    if (downloadPing) setFilterOpen(false);
  }, [downloadPing]);

  const updatesLabel = checkingUpdates ? t("action.checkingUpdates") : t("action.checkUpdates");

  return (
    <header
      ref={headerRef}
      className="@container flex min-h-(--topbar-h) flex-wrap items-stretch gap-x-(--space-4) border-b border-border bg-background px-(--space-4)"
    >
      <nav className="flex h-(--topbar-h) gap-1" aria-label={t("nav.label")}>
        {TABS.map((tab) => {
          const label = t(`nav.${tab}`);
          return (
            <button
              key={tab}
              type="button"
              className="relative inline-flex items-center gap-(--space-2) px-3.5 text-(length:--text-md) font-medium text-muted-foreground [transition:color_var(--dur)_var(--ease)] hover:text-foreground focus-visible:-outline-offset-2 aria-[current=page]:font-semibold aria-[current=page]:text-foreground"
              aria-current={activeTab === tab ? "page" : undefined}
              onClick={() => onSelectTab(tab)}
            >
              <span className="tab-label" data-text={label}>
                {label}
              </span>
              {tab === "library" && updateCount > 0 && (
                <span
                  className="tab-badge tabular"
                  aria-label={t("header.updatesBadge", { count: updateCount })}
                >
                  {updateCount}
                </span>
              )}
              {activeTab === tab && <TabIndicator layoutId="header-tab-ind" />}
            </button>
          );
        })}
      </nav>

      <div className="ms-auto flex min-h-(--topbar-h) flex-wrap items-center gap-(--space-2) py-(--space-2)">
        <Button
          variant="outline"
          onClick={onCheckUpdates}
          disabled={checkingUpdates || !modsDirExists}
          aria-label={updatesLabel}
        >
          <span className="@max-[62rem]:hidden">{updatesLabel}</span>
          <span className="hidden @max-[62rem]:inline">{t("action.checkUpdatesShort")}</span>
        </Button>
        <Button
          variant="outline"
          onClick={onOpenModsFolder}
          disabled={!modsDirExists}
          aria-label={t("action.modsFolder")}
        >
          <span className="@max-[62rem]:hidden">{t("action.modsFolder")}</span>
          <span className="hidden @max-[62rem]:inline">{t("action.modsFolderShort")}</span>
        </Button>
        <Button variant="secondary" onClick={onImportArchives} disabled={!modsDirExists}>
          <svg className="size-4 flex-none" viewBox="0 0 20 20" aria-hidden="true">
            <path
              d="M10 3v9m0 0-3.5-3.5M10 12l3.5-3.5M3.5 13v2.5a1 1 0 0 0 1 1h11a1 1 0 0 0 1-1V13"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.6"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
          {t("action.import")}
        </Button>
        <span className="mx-0.5 h-5 w-px bg-border" aria-hidden="true" />

        <Popover open={filterOpen} onOpenChange={setFilterOpen}>
          <PopoverTrigger asChild>
            <Button variant="outline">
              <svg className="size-4 flex-none" viewBox="0 0 20 20" aria-hidden="true">
                <path
                  d="M1.5 10S5 4 10 4s8.5 6 8.5 6S15 16 10 16 1.5 10 1.5 10Z"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.6"
                />
                <circle cx="10" cy="10" r="2.5" fill="currentColor" />
              </svg>
              {t("content.filter")}
              {contentMode !== "show" && (
                <span
                  className={`size-[0.4375rem] rounded-full ${contentMode === "only" ? "bg-warning" : "bg-primary"}`}
                  aria-hidden="true"
                />
              )}
            </Button>
          </PopoverTrigger>
          <PopoverTopbarAnchor />
          <PopoverContent open={filterOpen} aria-label={t("content.filter")}>
            <PopoverHeader title={t("content.filter")} />
            <div className="grid gap-(--space-3) p-(--space-4)">
              <fieldset>
                <legend className="sr-only">{t("content.filter")}</legend>
                <div className="relative grid grid-cols-4 rounded-md border border-border bg-background p-[3px]">
                  {MODES.map((mode) => (
                    <label
                      key={mode}
                      className="relative z-1 grid min-h-(--control-sm) cursor-pointer place-items-center rounded-sm text-(length:--text-sm) font-medium text-muted-foreground [transition:color_var(--dur)_var(--ease)] hover:text-foreground has-checked:font-semibold has-checked:text-foreground has-focus-visible:outline-2 has-focus-visible:-outline-offset-2 has-focus-visible:outline-(--ring)"
                    >
                      <input
                        type="radio"
                        name="content-mode"
                        value={mode}
                        checked={contentMode === mode}
                        onChange={() => onChangeContentMode(mode)}
                        className="pointer-events-none absolute inset-0 m-0 opacity-0"
                      />
                      {contentMode === mode && (
                        <motion.span
                          layoutId="cf-seg-ind"
                          className="absolute inset-0 -z-1 rounded-sm border border-(color:--border-strong) bg-muted"
                          aria-hidden="true"
                          transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
                        />
                      )}
                      {t(`content.mode.${mode}`)}
                    </label>
                  ))}
                </div>
              </fieldset>
              <fieldset className="grid">
                <legend className="mb-(--space-1) text-(length:--text-sm) font-semibold text-foreground">
                  {t("content.categories")}
                </legend>
                {[...Object.entries(KNOWN_RATINGS), ...Object.entries(ratingLabels).filter(([code]) => !(code in KNOWN_RATINGS))].map(
                  ([code, label]) => (
                    <label
                      key={code}
                      className="flex min-h-(--row-sm) cursor-pointer items-center gap-(--space-3) text-(length:--text-sm) has-disabled:cursor-not-allowed has-disabled:opacity-45"
                    >
                      <input
                        type="checkbox"
                        checked={!ratingOff.has(code)}
                        disabled={contentMode === "show"}
                        onChange={(e) => onToggleRating(code, e.target.checked)}
                        className="m-0 size-4 cursor-pointer accent-primary disabled:cursor-not-allowed"
                      />
                      {label}
                    </label>
                  ),
                )}
              </fieldset>
              {contentMode === "only" ? (
                <p className="text-(length:--text-xs) text-(color:--subtle-foreground)">{t("content.onlyHint")}</p>
              ) : (
                <>
                  <p className="text-(length:--text-xs) text-(color:--subtle-foreground)">{t("content.uncheckedShown")}</p>
                  <p className="text-(length:--text-xs) text-(color:--subtle-foreground)">{t("content.alwaysShown")}</p>
                </>
              )}
            </div>
          </PopoverContent>
        </Popover>

        <DownloadsMenu
          jobs={jobs}
          importErrors={importErrors}
          ping={downloadPing}
          onCancelJob={onCancelJob}
          onDismissJob={onDismissJob}
          onClearFinished={onClearFinished}
          onGoBrowse={onGoBrowse}
        />
        <span className="mx-0.5 h-5 w-px bg-border" aria-hidden="true" />

        {canLaunchGame ? (
          <Button onClick={onLaunchGame} disabled={launchingGame}>
            <AnimatePresence mode="wait" initial={false}>
              <motion.span
                key={launchingGame ? "launching" : "play"}
                className="inline-flex items-center gap-(--space-2)"
                {...swap}
                transition={{ duration: 0.16 }}
              >
                {launchingGame ? (
                  t("action.launching")
                ) : (
                  <>
                    <svg className="size-4 flex-none" viewBox="0 0 20 20" aria-hidden="true">
                      <path d="M6 4.5v11a.5.5 0 0 0 .76.43l9-5.5a.5.5 0 0 0 0-.86l-9-5.5A.5.5 0 0 0 6 4.5Z" fill="currentColor" />
                    </svg>
                    {t("action.play")}
                  </>
                )}
              </motion.span>
            </AnimatePresence>
          </Button>
        ) : (
          <Button
            variant="outline"
            className="border-[oklch(0.78_0.15_65/0.35)] text-foreground hover:border-[oklch(0.78_0.15_65/0.6)]"
            onClick={onSetupZzmi}
            title={zzmiStatus === "xxmi_without_zzmi" ? t("zzmi.statusNoZzmi") : t("zzmi.statusMissing")}
          >
            <span className="size-1.5 rounded-full bg-warning" aria-hidden="true" />
            {t("action.setupZzmi")}
          </Button>
        )}
      </div>
    </header>
  );
}
