import { useEffect, useRef, useState, type CSSProperties } from "react";
import { t } from "../i18n";
import type { DownloadProgress, DownloadStatus } from "../types/ipc";
import {
  formatBytes,
  formatSpeed,
  getDownloadFailureMessage,
  isDownloadActive,
} from "../utils/format";

interface DownloadsMenuProps {
  jobs: DownloadProgress[];
  importErrors: Map<number, string>;
  ping: number;
  onCancelJob: (jobId: number) => void;
  onDismissJob: (jobId: number) => void;
  onClearFinished: () => void;
  onGoBrowse: () => void;
}

const PANEL_ID = "downloads-panel";

function statusLabel(status: DownloadStatus): { text: string; tone: string } {
  if (status === "Queued") return { text: t("queue.statusQueued"), tone: "badge-muted" };
  if (status === "Probing") return { text: t("queue.statusProbing"), tone: "badge-muted" };
  if (status === "Downloading")
    return { text: t("queue.statusDownloading"), tone: "badge-info" };
  if (status === "Verifying")
    return { text: t("queue.statusVerifying"), tone: "badge-info" };
  if (status === "Completed") return { text: t("queue.statusCompleted"), tone: "badge-ok" };
  if (status === "Cancelled")
    return { text: t("queue.statusCancelled"), tone: "badge-muted" };
  return { text: t("queue.statusFailed"), tone: "badge-danger" };
}

function splitName(name: string): [string, string] {
  const dot = name.lastIndexOf(".");
  return dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ""];
}

export function DownloadsMenu({
  jobs,
  importErrors,
  ping,
  onCancelJob,
  onDismissJob,
  onClearFinished,
  onGoBrowse,
}: DownloadsMenuProps) {
  const panelRef = useRef<HTMLDivElement>(null);
  const timerRef = useRef<number | undefined>(undefined);
  const announcedErrorsRef = useRef<Set<number>>(new Set());
  const [announce, setAnnounce] = useState("");

  const errorOf = (job: DownloadProgress) =>
    getDownloadFailureMessage(job.status) ??
    (importErrors.has(job.id)
      ? t("downloads.importFailed", { name: job.file_name, error: importErrors.get(job.id) ?? "" })
      : null);

  const active = jobs.filter((j) => isDownloadActive(j.status));
  const finished = jobs.filter((j) => !isDownloadActive(j.status));
  const erroredIds = jobs.filter((j) => errorOf(j) !== null).map((j) => j.id);
  const aggIndeterminate = active.some((j) => j.total === 0);
  const aggTotal = active.reduce((s, j) => s + j.total, 0);
  const aggP = aggTotal > 0 ? active.reduce((s, j) => s + j.bytes, 0) / aggTotal : 0;

  // Auto open on a new job; close after 5s unless the panel is hovered or focused.
  useEffect(() => {
    const panel = panelRef.current;
    if (ping === 0 || !panel) return;
    const name = jobs[0]?.file_name;
    if (name) setAnnounce(t("downloads.announceStart", { name }));
    if (!panel.matches(":popover-open")) panel.showPopover();
    const armClose = () => {
      window.clearTimeout(timerRef.current);
      timerRef.current = window.setTimeout(() => {
        if (!panel.matches(":popover-open")) return;
        if (panel.matches(":hover, :focus-within")) {
          panel.addEventListener("mouseleave", armClose, { once: true });
          panel.addEventListener("focusout", armClose, { once: true });
          return;
        }
        panel.hidePopover();
      }, 5000);
    };
    const disarm = () => {
      window.clearTimeout(timerRef.current);
      panel.removeEventListener("mouseleave", armClose);
      panel.removeEventListener("focusout", armClose);
    };
    // A manual close cancels the auto-close, so a panel reopened by hand stays open.
    const onToggle = (e: Event) => {
      if ((e as ToggleEvent).newState === "closed") disarm();
    };
    panel.addEventListener("toggle", onToggle);
    armClose();
    return () => {
      disarm();
      panel.removeEventListener("toggle", onToggle);
    };
    // Only a new ping should reopen the panel, not every progress tick.
  }, [ping]);

  const erroredKey = erroredIds.join(",");
  useEffect(() => {
    for (const job of jobs) {
      if (erroredIds.includes(job.id) && !announcedErrorsRef.current.has(job.id)) {
        announcedErrorsRef.current.add(job.id);
        setAnnounce(t("downloads.announceError", { name: job.file_name }));
      }
    }
  }, [erroredKey]);

  const renderRow = (job: DownloadProgress) => {
    const isActive = isDownloadActive(job.status);
    const error = errorOf(job);
    const cancelled = job.status === "Cancelled";
    const done = job.status === "Completed" && !error;
    const indeterminate = isActive && job.total === 0;
    const pct =
      job.total > 0
        ? Math.min(100, Math.round((job.bytes / job.total) * 100))
        : job.status === "Completed"
          ? 100
          : 0;
    const badge = error ? statusLabel({ Failed: error }) : statusLabel(job.status);
    const [base, ext] = splitName(job.file_name);
    const bytes =
      job.total > 0
        ? t("downloads.bytes", { done: formatBytes(job.bytes), total: formatBytes(job.total) })
        : formatBytes(job.bytes);

    return (
      <li
        key={job.id}
        className={`dl-row${error ? " is-error" : ""}${cancelled ? " is-cancelled" : ""}`}
      >
        <div className="dl-name" title={job.file_name}>
          <span className="dl-base">{base}</span>
          <span className="dl-ext">{ext}</span>
        </div>
        {isActive ? (
          <button
            type="button"
            className="mini-btn"
            aria-label={t("downloads.cancel")}
            onClick={() => onCancelJob(job.id)}
          >
            {t("action.cancel")}
          </button>
        ) : (
          <button
            type="button"
            className="mini-btn"
            aria-label={t("downloads.remove")}
            onClick={() => onDismissJob(job.id)}
          >
            {t("action.remove")}
          </button>
        )}
        <div
          className={`progress${done ? " is-done" : ""}${error ? " is-error" : ""}${indeterminate ? " is-indeterminate" : ""}`}
          style={{ "--p": pct / 100 } as CSSProperties}
          role="progressbar"
          aria-label={job.file_name}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={indeterminate ? undefined : pct}
        >
          <span className="progress-fill" />
        </div>
        <p className="dl-meta">
          <span className={`badge ${badge.tone}`}>{badge.text}</span>
          {error ? (
            <span>{error}</span>
          ) : (
            <span className="tabular">
              {job.total > 0 ? `${pct}% · ` : ""}
              {bytes}
              {isActive ? ` · ${formatSpeed(job.speed_bps)}` : ""}
            </span>
          )}
        </p>
      </li>
    );
  };

  return (
    <>
      <button
        type="button"
        className={`btn dl-btn${erroredIds.length > 0 ? " has-error" : ""}`}
        popoverTarget={PANEL_ID}
        aria-label={
          active.length > 0
            ? t("downloads.buttonActive", { count: active.length })
            : t("downloads.button")
        }
      >
        {active.length > 0 && (
          <svg
            className={`dl-ring${aggIndeterminate ? " is-indeterminate" : ""}`}
            viewBox="0 0 20 20"
            style={{ "--p": aggP } as CSSProperties}
            aria-hidden="true"
          >
            <circle className="track" cx="10" cy="10" r="7.5" pathLength={100} />
            <circle className="bar" cx="10" cy="10" r="7.5" pathLength={100} />
          </svg>
        )}
        {t("downloads.button")}
        {active.length > 0 && <span className="dl-count tabular">{active.length}</span>}
      </button>

      <span className="visually-hidden" aria-live="polite">
        {announce}
      </span>

      <div ref={panelRef} id={PANEL_ID} className="pop" popover="auto" aria-label={t("queue.title")}>
        <div className="pop-head">
          <h2>{t("queue.title")}</h2>
          {finished.length > 0 && (
            <button type="button" className="mini-btn" onClick={onClearFinished}>
              {t("queue.clearFinished")}
            </button>
          )}
        </div>

        {jobs.length === 0 ? (
          <div className="dl-empty">
            <p>{t("queue.empty")}</p>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => {
                panelRef.current?.hidePopover();
                onGoBrowse();
              }}
            >
              {t("downloads.goBrowse")}
            </button>
          </div>
        ) : (
          <>
            {active.length > 0 && (
              <section className="dl-section">
                <h3 className="col-head">{t("downloads.sectionActive")}</h3>
                <ul>{active.map(renderRow)}</ul>
              </section>
            )}
            {finished.length > 0 && (
              <section className="dl-section">
                <h3 className="col-head">{t("downloads.sectionFinished")}</h3>
                <ul>{finished.map(renderRow)}</ul>
              </section>
            )}
          </>
        )}
      </div>
    </>
  );
}
