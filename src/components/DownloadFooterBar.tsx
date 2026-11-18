import { t } from "../i18n";
import type { DownloadProgress, DownloadStatus } from "../types/ipc";
import {
  formatBytes,
  formatSpeed,
  getDownloadFailureMessage,
  isDownloadActive,
} from "../utils/format";

interface DownloadFooterBarProps {
  jobs: DownloadProgress[];
  onCancelJob: (jobId: number) => void;
  onDismissJob: (jobId: number) => void;
  onClearFinished: () => void;
}

function statusLabel(status: DownloadStatus): { text: string; tone: string } {
  if (status === "Queued") return { text: t("queue.statusQueued"), tone: "badge-muted" };
  if (status === "Probing") return { text: t("queue.statusProbing"), tone: "badge-muted" };
  if (status === "Downloading")
    return { text: t("queue.statusDownloading"), tone: "badge-accent" };
  if (status === "Verifying")
    return { text: t("queue.statusVerifying"), tone: "badge-accent" };
  if (status === "Completed") return { text: t("queue.statusCompleted"), tone: "badge-ok" };
  if (status === "Cancelled")
    return { text: t("queue.statusCancelled"), tone: "badge-muted" };
  return { text: t("queue.statusFailed"), tone: "badge-warn" };
}

export function DownloadFooterBar({
  jobs,
  onCancelJob,
  onDismissJob,
  onClearFinished,
}: DownloadFooterBarProps) {
  const hasFinished = jobs.some((j) => !isDownloadActive(j.status));

  return (
    <footer className="footer-queue" aria-label={t("queue.title")}>
      <div className="footer-queue-head">
        <span className="tactical-heading footer-queue-title">
          {t("queue.title")} ({jobs.length})
        </span>
        {hasFinished && (
          <button type="button" className="mini-btn" onClick={onClearFinished}>
            {t("queue.clearFinished")}
          </button>
        )}
      </div>

      {jobs.length === 0 ? (
        <div className="footer-queue-idle">{t("queue.empty")}</div>
      ) : (
        <div className="footer-queue-list">
          {jobs.map((job) => {
            const active = isDownloadActive(job.status);
            const pct =
              job.total > 0
                ? Math.min(100, Math.round((job.bytes / job.total) * 100))
                : job.status === "Completed"
                  ? 100
                  : 0;
            const { text, tone } = statusLabel(job.status);
            const failure = getDownloadFailureMessage(job.status);

            return (
              <div key={job.id} className="queue-item">
                <span className={`badge ${tone}`}>{text}</span>
                <span className="queue-filename" title={failure ?? job.file_name}>
                  {job.file_name}
                </span>
                <div className="queue-bar-wrap" aria-label={`${pct}%`}>
                  <div
                    className={`queue-bar-fill ${failure ? "is-failed" : ""}`}
                    style={{ width: `${pct}%` }}
                  />
                </div>
                <span className="queue-stats tabular">
                  {pct}% {job.total > 0 ? `(${formatBytes(job.bytes)}/${formatBytes(job.total)})` : ""}
                </span>
                <span className="queue-speed tabular">
                  {active ? formatSpeed(job.speed_bps) : ""}
                </span>
                <span className="queue-source mono-cell">{job.source || "-"}</span>
                {failure && (
                  <span className="queue-error" title={failure}>
                    {failure}
                  </span>
                )}
                {active ? (
                  <button
                    type="button"
                    className="mini-btn"
                    onClick={() => onCancelJob(job.id)}
                  >
                    {t("action.cancel")}
                  </button>
                ) : (
                  <button
                    type="button"
                    className="mini-btn"
                    onClick={() => onDismissJob(job.id)}
                  >
                    {t("action.dismiss")}
                  </button>
                )}
              </div>
            );
          })}
        </div>
      )}
    </footer>
  );
}
