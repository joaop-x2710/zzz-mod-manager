import { useEffect, useRef, useState, type CSSProperties } from "react";
import { t } from "../i18n";
import type { DownloadProgress, DownloadStatus } from "../types/ipc";
import {
  formatBytes,
  formatSpeed,
  getDownloadFailureMessage,
  isDownloadActive,
} from "../utils/format";
import { cn } from "../lib/utils";
import { Badge } from "./ui/badge";
import { Button } from "./ui/button";
import {
  Popover,
  PopoverContent,
  PopoverHeader,
  PopoverTopbarAnchor,
  PopoverTrigger,
} from "./ui/popover";

interface DownloadsMenuProps {
  jobs: DownloadProgress[];
  importErrors: Map<number, string>;
  ping: number;
  onCancelJob: (jobId: number) => void;
  onDismissJob: (jobId: number) => void;
  onClearFinished: () => void;
  onGoBrowse: () => void;
}

type Tone = "neutral" | "update" | "ok" | "danger";

function statusLabel(status: DownloadStatus): { text: string; tone: Tone } {
  if (status === "Queued") return { text: t("queue.statusQueued"), tone: "neutral" };
  if (status === "Probing") return { text: t("queue.statusProbing"), tone: "neutral" };
  if (status === "Downloading")
    return { text: t("queue.statusDownloading"), tone: "update" };
  if (status === "Verifying")
    return { text: t("queue.statusVerifying"), tone: "update" };
  if (status === "Completed") return { text: t("queue.statusCompleted"), tone: "ok" };
  if (status === "Cancelled")
    return { text: t("queue.statusCancelled"), tone: "neutral" };
  return { text: t("queue.statusFailed"), tone: "danger" };
}

function splitName(name: string): [string, string] {
  const dot = name.lastIndexOf(".");
  return dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ""];
}

const sectionHead =
  "flex items-center gap-(--space-3) px-4 pt-2 pb-1 font-sans text-(length:--text-xs) font-medium tracking-normal text-(color:--subtle-foreground)";

export function DownloadsMenu({
  jobs,
  importErrors,
  ping,
  onCancelJob,
  onDismissJob,
  onClearFinished,
  onGoBrowse,
}: DownloadsMenuProps) {
  const [open, setOpen] = useState(false);
  const panelRef = useRef<HTMLDivElement>(null);
  const timerRef = useRef<number | undefined>(undefined);
  const disarmRef = useRef<() => void>(undefined);
  const pingOpenRef = useRef(false);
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

  // A manual close cancels the auto-close, so a panel reopened by hand stays open.
  const changeOpen = (next: boolean) => {
    pingOpenRef.current = false;
    setOpen(next);
    if (!next) disarmRef.current?.();
  };

  // Auto open on a new job; close after 5s unless the panel is hovered or focused.
  useEffect(() => {
    if (ping === 0) return;
    const name = jobs[0]?.file_name;
    if (name) setAnnounce(t("downloads.announceStart", { name }));
    if (!open) pingOpenRef.current = true;
    setOpen(true);
    let watched: HTMLDivElement | null = null;
    const armClose = () => {
      window.clearTimeout(timerRef.current);
      timerRef.current = window.setTimeout(() => {
        const panel = panelRef.current;
        if (!panel) return;
        if (panel.matches(":hover, :focus-within")) {
          watched = panel;
          panel.addEventListener("mouseleave", armClose, { once: true });
          panel.addEventListener("focusout", armClose, { once: true });
          return;
        }
        setOpen(false);
      }, 5000);
    };
    const disarm = () => {
      window.clearTimeout(timerRef.current);
      watched?.removeEventListener("mouseleave", armClose);
      watched?.removeEventListener("focusout", armClose);
    };
    disarmRef.current = disarm;
    armClose();
    return disarm;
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
        className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1.5 pt-2 pr-3 pb-2.5 pl-4 [&+&]:border-t [&+&]:border-border"
      >
        <div
          className={cn(
            "flex min-w-0 text-(length:--text-sm) font-medium",
            error || cancelled ? "text-muted-foreground" : "text-foreground",
          )}
          title={job.file_name}
        >
          <span className="min-w-0 truncate">{base}</span>
          <span className="flex-none">{ext}</span>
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
          className="relative col-span-full h-[4px] overflow-hidden rounded-full bg-[oklch(1_0_0/0.08)]"
          style={{ "--p": pct / 100 } as CSSProperties}
          role="progressbar"
          aria-label={job.file_name}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={indeterminate ? undefined : pct}
        >
          <span
            className={cn(
              "absolute inset-0 block origin-left rounded-[inherit] [transition:transform_300ms_var(--ease)]",
              cancelled
                ? "bg-[oklch(1_0_0/0.25)]"
                : error
                  ? "bg-destructive"
                  : done
                    ? "bg-success"
                    : "bg-info",
              indeterminate
                ? "w-[35%] animate-[indeterminate_1.3s_var(--ease)_infinite]"
                : "[transform:scaleX(var(--p,0))]",
            )}
          />
        </div>
        <p
          className={cn(
            "col-span-full flex flex-wrap items-center gap-(--space-2) text-(length:--text-xs)",
            error ? "text-destructive" : "text-muted-foreground",
          )}
        >
          <Badge variant={badge.tone}>{badge.text}</Badge>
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
    <Popover open={open} onOpenChange={changeOpen}>
      <PopoverTrigger asChild>
        <Button
          variant="outline"
          className={cn(
            erroredIds.length > 0 &&
              "border-[oklch(0.68_0.19_25/0.55)] hover:border-[oklch(0.68_0.19_25/0.55)]",
          )}
          aria-label={
            active.length > 0
              ? t("downloads.buttonActive", { count: active.length })
              : t("downloads.button")
          }
        >
          {active.length > 0 && (
            <svg
              className={cn(
                "size-[1.125rem] flex-none -rotate-90",
                aggIndeterminate && "animate-[dl-ring-spin_1.1s_linear_infinite]",
              )}
              viewBox="0 0 20 20"
              style={{ "--p": aggP } as CSSProperties}
              aria-hidden="true"
            >
              <circle
                className="fill-none stroke-[oklch(1_0_0/0.12)] stroke-[2.5]"
                cx="10"
                cy="10"
                r="7.5"
                pathLength={100}
              />
              <circle
                className={cn(
                  "fill-none stroke-info stroke-[2.5] [stroke-dasharray:100] [stroke-linecap:round] [transition:stroke-dashoffset_400ms_var(--ease)]",
                  aggIndeterminate
                    ? "[stroke-dashoffset:68]"
                    : "[stroke-dashoffset:calc(100_-_var(--p,0)_*_100)]",
                )}
                cx="10"
                cy="10"
                r="7.5"
                pathLength={100}
              />
            </svg>
          )}
          {t("downloads.button")}
          {active.length > 0 && (
            <span className="font-mono text-(length:--text-xs) font-medium text-info tabular">
              {active.length}
            </span>
          )}
        </Button>
      </PopoverTrigger>
      <PopoverTopbarAnchor />

      <span className="sr-only" aria-live="polite">
        {announce}
      </span>

      <PopoverContent
        ref={panelRef}
        open={open}
        aria-label={t("queue.title")}
        onOpenAutoFocus={(e) => {
          // A ping open must not pull focus away from what the user is doing
          if (pingOpenRef.current) e.preventDefault();
          pingOpenRef.current = false;
        }}
      >
        <PopoverHeader title={t("queue.title")}>
          {finished.length > 0 && (
            <button type="button" className="mini-btn" onClick={onClearFinished}>
              {t("queue.clearFinished")}
            </button>
          )}
        </PopoverHeader>

        {jobs.length === 0 ? (
          <div className="grid justify-items-start gap-(--space-3) p-(--space-4) text-(length:--text-sm) text-muted-foreground">
            <p>{t("queue.empty")}</p>
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                changeOpen(false);
                onGoBrowse();
              }}
            >
              {t("downloads.goBrowse")}
            </Button>
          </div>
        ) : (
          <>
            {active.length > 0 && (
              <section className="[&+&]:border-t [&+&]:border-border">
                <h3 className={sectionHead}>{t("downloads.sectionActive")}</h3>
                <ul>{active.map(renderRow)}</ul>
              </section>
            )}
            {finished.length > 0 && (
              <section className="[&+&]:border-t [&+&]:border-border">
                <h3 className={sectionHead}>{t("downloads.sectionFinished")}</h3>
                <ul>{finished.map(renderRow)}</ul>
              </section>
            )}
          </>
        )}
      </PopoverContent>
    </Popover>
  );
}
