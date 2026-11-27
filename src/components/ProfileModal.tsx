import {
  useEffect,
  useId,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";
import { openUrl } from "@tauri-apps/plugin-opener";
import { t } from "../i18n";
import { gbUpdates } from "../api/tauri";
import { cn } from "../lib/utils";
import { Thumb } from "./Thumb";
import { DownloadFilesModal } from "./DownloadFilesModal";
import { TabIndicator } from "./ui/TabIndicator";
import { Badge } from "./ui/badge";
import { Button } from "./ui/button";
import { Dialog, DialogTitle } from "./ui/dialog";
import {
  ProfileSkeleton,
  loadProfileShape,
  saveProfileShape,
} from "./ui/AdaptiveSkeleton";
import type { LibraryModDto, ModProfile, ModUpdate } from "../types/ipc";
import {
  formatBytes,
  formatCount,
  formatDateTime,
  formatEpochDate,
  formatError,
  formatRelativeDate,
  sanitizeHtmlToText,
} from "../utils/format";

interface ProfileModalProps {
  modId: number | null;
  profile: ModProfile | null;
  loading: boolean;
  isInstalled: boolean;
  isDownloading: boolean;
  installedMod: LibraryModDto | null;
  togglingInstalled: boolean;
  modsDirExists: boolean;
  onClose: () => void;
  onDownload: (modId: number, fileId: number, fileName: string) => void;
  onToggleMod: (mod: LibraryModDto) => void;
  onDeleteMod: (mod: LibraryModDto) => void;
}

const TABS = ["overview", "changelog", "files"] as const;
type Tab = (typeof TABS)[number];

interface ChangelogState {
  items: ModUpdate[];
  page: number;
  done: boolean;
}

const ICONS = {
  published: "M3 5h14v12H3zM3 9h14M7 3v4m6-4v4",
  modified: "M4 16l1-4 8-8 3 3-8 8zM11 6l3 3",
  downloads: "M10 3v10m-4-4 4 4 4-4M4 17h12",
  likes: "M10 16.5S3 12 3 7.5A3.5 3.5 0 0 1 10 6a3.5 3.5 0 0 1 7 1.5C17 12 10 16.5 10 16.5Z",
  trash: "M4 6h12m-9.5 0 .7 10.5h5.6L13.5 6M8 6V4h4v2m-3.5 3v4.5m3-4.5v4.5",
};

const link =
  "border-0 p-(--space-1) text-(length:--text-sm) text-muted-foreground underline-offset-[0.2em] [transition:color_var(--dur)_var(--ease)] hover:text-foreground hover:underline";
const prose = "text-(length:--text-sm) whitespace-pre-wrap text-muted-foreground wrap-anywhere";

function ChipIcon({ d, className = "icon" }: { d: string; className?: string }) {
  return (
    <svg className={className} viewBox="0 0 20 20" aria-hidden="true">
      <path d={d} fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" />
    </svg>
  );
}

export function ProfileModal({
  modId,
  profile,
  loading,
  isInstalled,
  isDownloading,
  installedMod,
  togglingInstalled,
  modsDirExists,
  onClose,
  onDownload,
  onToggleMod,
  onDeleteMod,
}: ProfileModalProps) {
  const [activePreviewIdx, setActivePreviewIdx] = useState(0);
  const [queuedFileIds, setQueuedFileIds] = useState<Set<number>>(new Set());
  const [tab, setTab] = useState<Tab>("overview");
  const [pickerOpen, setPickerOpen] = useState(false);
  const [log, setLog] = useState<ChangelogState | null>(null);
  const [logBusy, setLogBusy] = useState(false);
  const [logError, setLogError] = useState<string | null>(null);
  const [profileShape, setProfileShape] = useState(loadProfileShape);
  const logReq = useRef(0);
  const baseId = useId();
  const tabId = (k: Tab) => `${baseId}-tab-${k}`;
  const panelId = `${baseId}-panel`;
  const hintId = `${baseId}-dl-hint`;

  useEffect(() => {
    if (modId !== null) setProfileShape(loadProfileShape());
    setActivePreviewIdx(0);
    setQueuedFileIds(new Set());
    setTab("overview");
    setPickerOpen(false);
    setLog(null);
    setLogBusy(false);
    setLogError(null);
    logReq.current += 1;
  }, [modId]);

  useEffect(() => {
    if (!profile) return;
    const plain = sanitizeHtmlToText(profile.description);
    const lines = Math.min(7, Math.max(2, plain ? Math.ceil(plain.length / 110) : 2));
    saveProfileShape({
      previews: Math.min(8, profile.preview_urls.length),
      paragraphs: lines,
      tab,
    });
  }, [profile, tab]);

  const activePreviewUrl =
    profile && profile.preview_urls.length > 0
      ? profile.preview_urls[Math.min(activePreviewIdx, profile.preview_urls.length - 1)]
      : null;

  const plainDescription = profile ? sanitizeHtmlToText(profile.description) : "";

  const handleOpenExternal = () => {
    if (!profile?.profile_url) return;
    if (profile.profile_url.startsWith("https://") || profile.profile_url.startsWith("http://")) {
      void openUrl(profile.profile_url);
    }
  };

  const loadLog = (page: number) => {
    if (modId === null) return;
    const req = logReq.current;
    setLogBusy(true);
    setLogError(null);
    gbUpdates(modId, page)
      .then((p) => {
        if (logReq.current !== req) return;
        setLog((prev) => ({
          items: page === 1 ? p.records : [...(prev?.items ?? []), ...p.records],
          page,
          done: p.is_completed || p.records.length === 0,
        }));
      })
      .catch((err) => logReq.current === req && setLogError(formatError(err)))
      .finally(() => logReq.current === req && setLogBusy(false));
  };

  const selectTab = (next: Tab) => {
    setTab(next);
    // Changelog loads on first visit only
    if (next === "changelog" && !log && !logBusy) loadLog(1);
  };

  const handleTabKey = (e: ReactKeyboardEvent) => {
    const i = TABS.indexOf(tab);
    const next =
      e.key === "ArrowRight"
        ? TABS[(i + 1) % TABS.length]
        : e.key === "ArrowLeft"
          ? TABS[(i - 1 + TABS.length) % TABS.length]
          : e.key === "Home"
            ? TABS[0]
            : e.key === "End"
              ? TABS[TABS.length - 1]
              : null;
    if (!next) return;
    e.preventDefault();
    selectTab(next);
    document.getElementById(tabId(next))?.focus();
  };

  const canDownload = !!profile && modsDirExists && profile.files.length > 0;

  const chips = profile
    ? ([
        {
          key: "published",
          label: t("profile.published"),
          value: formatRelativeDate(profile.date_added),
          title: formatDateTime(profile.date_added),
        },
        {
          key: "modified",
          label: t("profile.lastModified"),
          value: formatRelativeDate(profile.date_modified),
          title: formatDateTime(profile.date_modified),
        },
        {
          key: "downloads",
          label: t("profile.downloads"),
          value: formatCount(profile.download_count),
        },
        {
          key: "likes",
          label: t("profile.likes"),
          value: formatCount(profile.like_count),
        },
      ] as const)
    : [];

  return (
    <>
      {/* The file picker is its own Radix layer on top, so Esc and outside clicks only close it */}
      <Dialog
        open={modId !== null}
        onCancel={onClose}
        overlayClassName="p-(--space-5) backdrop-blur-[3px]"
        className="max-h-[90dvh] min-h-0 w-[min(64rem,92vw)]"
        aria-describedby={undefined}
      >
              <div className="flex items-center justify-between gap-(--space-3) border-b border-border bg-background px-(--space-5) py-(--space-4)">
                <div className="flex min-w-0 items-center gap-(--space-3)">
                  <DialogTitle className="tactical-heading truncate text-(length:--text-xl) leading-[1.25] font-semibold">
                    {profile ? profile.name : t("profile.loading")}
                  </DialogTitle>
                  {isInstalled && <Badge variant="ok">{t("browse.installed")}</Badge>}
                </div>
                <Button variant="outline" onClick={onClose}>
                  {t("action.close")}
                </Button>
              </div>

              {loading || !profile ? (
                <ProfileSkeleton shape={profileShape} />
              ) : (
            <div className="drawer-body">
              <div className="pf-meta">
                <div className="profile-meta-bar">
                  <span>
                    {t("profile.author", {
                      name: profile.submitter_name || "-",
                    })}
                  </span>
                  {profile.category_name && (
                    <span>{t("profile.category", { name: profile.category_name })}</span>
                  )}
                </div>
                <dl className="pf-chips">
                  {chips.map((c) => (
                    <div key={c.key} className="pf-chip">
                      <ChipIcon
                        d={ICONS[c.key]}
                        className="size-[0.9375rem] flex-none text-(color:--subtle-foreground)"
                      />
                      <dt className="font-medium text-(color:--subtle-foreground)">{c.label}</dt>
                      <dd className="tabular font-semibold text-foreground" title={"title" in c ? c.title : undefined}>
                        {c.value}
                      </dd>
                    </div>
                  ))}
                </dl>
              </div>

              <div className="profile-preview-section">
                {activePreviewUrl && (
                  <Thumb
                    src={activePreviewUrl}
                    alt={profile.name}
                    fit="contain"
                    eager
                    className="profile-preview-stage"
                  />
                )}

                <div className="pf-row">
                  <div className="profile-preview-strip">
                    {profile.preview_urls.length > 1 &&
                      profile.preview_urls.map((url, idx) => (
                        <button
                          key={url}
                          type="button"
                          className="strip-thumb-btn"
                          aria-pressed={idx === activePreviewIdx}
                          aria-label={t("profile.previewN", { n: idx + 1 })}
                          onClick={() => setActivePreviewIdx(idx)}
                        >
                          <img src={url} alt="" className="block size-full object-cover object-top" loading="lazy" />
                        </button>
                      ))}
                  </div>
                  <div className="pf-dl">
                    {installedMod ? (
                      <div className="flex flex-wrap items-center gap-(--space-2)">
                        <label
                          className={cn(
                            "inline-flex min-h-(--control-lg) cursor-pointer items-center gap-(--space-3) rounded-md border border-(color:--border-strong) bg-background px-(--space-4) text-(length:--text-sm) font-semibold whitespace-nowrap text-foreground [transition:border-color_var(--dur)_var(--ease),background-color_var(--dur)_var(--ease)] hover:border-[oklch(1_0_0/0.24)] hover:bg-popover",
                            // The enabled border also wins over the hover border
                            installedMod.enabled &&
                              "border-[oklch(0.951_0.21_116.3/0.35)] hover:border-[oklch(0.951_0.21_116.3/0.35)]",
                          )}
                        >
                          <input
                            type="checkbox"
                            role="switch"
                            className="switch"
                            checked={installedMod.enabled}
                            disabled={togglingInstalled}
                            aria-disabled={togglingInstalled ? "true" : undefined}
                            onChange={() => {
                              if (!togglingInstalled) onToggleMod(installedMod);
                            }}
                          />
                          <span>
                            {installedMod.enabled
                              ? t("profile.modEnabled")
                              : t("profile.modDisabled")}
                          </span>
                        </label>
                        <button
                          type="button"
                          className="inline-flex min-h-(--control-lg) cursor-pointer items-center justify-center gap-(--space-2) rounded-md border border-transparent bg-[oklch(0.55_0.19_25)] px-(--space-4) text-(length:--text-sm) font-semibold whitespace-nowrap text-white [transition:background-color_var(--dur)_var(--ease),scale_var(--dur-fast)_ease-out] hover:bg-[oklch(0.49_0.2_25)] active:scale-97"
                          onClick={() => onDeleteMod(installedMod)}
                        >
                          <ChipIcon d={ICONS.trash} />
                          {t("profile.deleteMod")}
                        </button>
                      </div>
                    ) : (
                      <>
                        <Button
                          className="pf-dl-btn"
                          disabled={!canDownload || isDownloading}
                          aria-disabled={!canDownload || isDownloading ? "true" : undefined}
                          aria-describedby={canDownload || isDownloading ? undefined : hintId}
                          onClick={() => setPickerOpen(true)}
                        >
                          {isDownloading ? (
                            <>
                              <span className="spin" aria-hidden="true" />
                              {t("profile.downloadingBtn")}
                            </>
                          ) : (
                            <>
                              <ChipIcon d={ICONS.downloads} />
                              {t("profile.download")}
                            </>
                          )}
                        </Button>
                        {!canDownload && (
                          <p className="text-(length:--text-xs) text-warning" id={hintId}>
                            {modsDirExists ? t("profile.noFiles") : t("banner.missingDir.title")}
                          </p>
                        )}
                      </>
                    )}
                    <div className="flex items-center justify-end gap-(--space-4)">
                      {installedMod && canDownload && (
                        <button
                          type="button"
                          className={link}
                          onClick={() => setPickerOpen(true)}
                        >
                          {t("profile.downloadMore")}
                        </button>
                      )}
                      {profile.profile_url && (
                        <button type="button" className={link} onClick={handleOpenExternal}>
                          {t("profile.openExternal")}
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              </div>

              <div
                className="pf-tabs"
                role="tablist"
                aria-label={t("profile.tabsLabel")}
                onKeyDown={handleTabKey}
              >
                {TABS.map((k) => {
                  const label =
                    k === "files"
                      ? t("profile.filesHeader", {
                          count: profile.files.length,
                        })
                      : t(k === "overview" ? "profile.tabOverview" : "profile.tabChangelog");
                  return (
                    <button
                      key={k}
                      id={tabId(k)}
                      type="button"
                      role="tab"
                      className="tab-btn"
                      aria-selected={tab === k}
                      aria-controls={panelId}
                      tabIndex={tab === k ? 0 : -1}
                      onClick={() => selectTab(k)}
                    >
                      <span className="tab-label" data-text={label}>
                        {label}
                      </span>
                      {tab === k && <TabIndicator layoutId="profile-tab-ind" />}
                    </button>
                  );
                })}
              </div>

              <div
                className="pf-panel focus-visible:outline-offset-4"
                id={panelId}
                role="tabpanel"
                aria-labelledby={tabId(tab)}
                tabIndex={0}
              >
                {tab === "overview" && (
                  <div className="profile-description">
                    {plainDescription || t("profile.noDescription")}
                  </div>
                )}

                {tab === "changelog" && (
                  <div aria-live="polite" aria-busy={logBusy}>
                    {log && log.items.length === 0 && (
                      <p className="empty-copy">{t("profile.noChangelog")}</p>
                    )}
                    {log && log.items.length > 0 && (
                      <ol className="grid gap-(--space-3)">
                        {log.items.map((u) => {
                          const body = sanitizeHtmlToText(u.text);
                          return (
                            <li key={u.id} className="grid gap-(--space-2) rounded-md border border-border bg-background p-(--space-3)">
                              <div className="flex flex-wrap items-center gap-x-(--space-3) gap-y-(--space-2)">
                                <h3 className="text-(length:--text-md) font-semibold text-foreground wrap-anywhere">{u.name}</h3>
                                {u.version && (
                                  <Badge>
                                    {t("conflict.version", {
                                      version: u.version,
                                    })}
                                  </Badge>
                                )}
                                <span
                                  className="ms-auto text-(length:--text-xs) text-(color:--subtle-foreground) tabular"
                                  title={formatDateTime(u.date_added)}
                                >
                                  {formatEpochDate(u.date_added)}
                                </span>
                              </div>
                              {u.changes.length > 0 && (
                                <ul className="grid gap-1.5 text-(length:--text-sm) text-muted-foreground wrap-anywhere">
                                  {u.changes.map((c, i) => (
                                    <li key={i}>
                                      {c.category && (
                                        <span className="me-(--space-2) text-(length:--text-xs) font-semibold text-foreground">{c.category}</span>
                                      )}
                                      {sanitizeHtmlToText(c.text)}
                                    </li>
                                  ))}
                                </ul>
                              )}
                              {body && <p className={prose}>{body}</p>}
                            </li>
                          );
                        })}
                      </ol>
                    )}
                    {logBusy && (
                      <div
                        className="sk-list [ol+&]:mt-(--space-3)"
                        role="status"
                        aria-label={t("profile.changelogLoading")}
                      >
                        <span className="sk-line" />
                        <span className="sk-line short" />
                      </div>
                    )}
                    {logError && (
                      <div className="grid justify-items-start gap-(--space-3) [ol+&]:mt-(--space-3)" role="alert">
                        <p className="text-(length:--text-sm) text-destructive wrap-anywhere">{logError}</p>
                        <Button variant="outline" size="sm" onClick={() => loadLog(log ? log.page + 1 : 1)}>
                          {t("reinstall.retry")}
                        </Button>
                      </div>
                    )}
                    {log && !log.done && !logBusy && !logError && (
                      <Button
                        variant="outline"
                        size="sm"
                        className="mt-(--space-3)"
                        onClick={() => loadLog(log.page + 1)}
                      >
                        {t("browse.loadMore")}
                      </Button>
                    )}
                  </div>
                )}

                {tab === "files" &&
                  (profile.files.length === 0 ? (
                    <p className="empty-copy">{t("profile.noFiles")}</p>
                  ) : (
                    <ul className="flex flex-col overflow-hidden rounded-md border border-border bg-background">
                      {profile.files.map((file) => (
                        <li
                          key={file.id}
                          className="flex items-center justify-between gap-(--space-3) border-b border-border px-3.5 py-3 last:border-b-0"
                        >
                          <div className="min-w-0 flex-1">
                            <span className="font-mono text-(length:--text-sm) font-medium break-all text-foreground">{file.name}</span>
                            <div className="mt-(--space-1) flex flex-wrap gap-(--space-3) text-(length:--text-xs) text-muted-foreground tabular">
                              <span>{formatBytes(file.size)}</span>
                              <span>{formatEpochDate(file.date_added)}</span>
                              {file.download_count != null && (
                                <span>
                                  {t("browse.downloads", {
                                    count: formatCount(file.download_count),
                                  })}
                                </span>
                              )}
                            </div>
                            {file.description && <p className={prose}>{file.description}</p>}
                            {file.md5 && (
                              <p className="mt-(--space-1) font-mono text-[0.6875rem] tracking-normal text-(color:--subtle-foreground) tabular-nums wrap-anywhere">
                                {t("profile.md5", { hash: file.md5 })}
                              </p>
                            )}
                          </div>
                        </li>
                      ))}
                    </ul>
                  ))}
              </div>
            </div>
          )}
      </Dialog>

      <DownloadFilesModal
        profile={pickerOpen ? profile : null}
        modsDirExists={modsDirExists}
        queuedFileIds={queuedFileIds}
        onCancel={() => setPickerOpen(false)}
        onConfirm={(ids) => {
          if (!profile) return;
          setPickerOpen(false);
          setQueuedFileIds((prev) => new Set([...prev, ...ids]));
          for (const id of ids) {
            const file = profile.files.find((f) => f.id === id);
            if (file) onDownload(profile.id, file.id, file.name);
          }
        }}
      />
    </>
  );
}
