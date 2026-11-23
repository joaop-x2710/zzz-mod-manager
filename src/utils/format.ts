import type { DownloadStatus } from "../types/ipc";

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB"];
  let idx = 0;
  let val = bytes;
  while (val >= 1024 && idx < units.length - 1) {
    val /= 1024;
    idx++;
  }
  const decimals = idx >= 2 ? 1 : 0;
  return `${val.toFixed(decimals)} ${units[idx]}`;
}

export function formatSpeed(bps: number): string {
  if (!Number.isFinite(bps) || bps <= 0) return "0 KB/s";
  if (bps >= 1024 * 1024) {
    return `${(bps / (1024 * 1024)).toFixed(1)} MB/s`;
  }
  return `${Math.max(1, Math.round(bps / 1024))} KB/s`;
}

export function formatEpochDate(epochSecs: number): string {
  if (!epochSecs) return "-";
  const d = new Date(epochSecs * 1000);
  if (Number.isNaN(d.getTime())) return "-";
  return d.toISOString().slice(0, 10);
}

const RELATIVE_STEPS: [Intl.RelativeTimeFormatUnit, number][] = [
  ["year", 365 * 86400],
  ["month", 30 * 86400],
  ["day", 86400],
  ["hour", 3600],
  ["minute", 60],
];
const relativeFormat = new Intl.RelativeTimeFormat("en-US", { numeric: "auto" });

/** "16 days ago" style; "-" when GameBanana sent no date. */
export function formatRelativeDate(epochSecs: number): string {
  if (!epochSecs) return "-";
  const diff = epochSecs - Date.now() / 1000;
  for (const [unit, secs] of RELATIVE_STEPS) {
    if (Math.abs(diff) >= secs) return relativeFormat.format(Math.trunc(diff / secs), unit);
  }
  return relativeFormat.format(0, "minute");
}

export function formatDateTime(epochSecs: number): string {
  if (!epochSecs) return "-";
  return new Date(epochSecs * 1000).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" });
}

export const formatCount = (n: number) => n.toLocaleString("en-US");

/**
 * Converts untrusted GameBanana HTML descriptions to clean plain text
 * without inserting raw HTML into the live DOM.
 */
export function sanitizeHtmlToText(input: string | null | undefined): string {
  if (!input) return "";
  const withBreaks = input
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|li|h[1-6]|tr)>/gi, "\n")
    .replace(/<li[^>]*>/gi, "- ");
  const doc = new DOMParser().parseFromString(withBreaks, "text/html");
  const text = doc.body.textContent ?? "";
  return text
    .replace(/\u00a0/g, " ")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function isDownloadActive(status: DownloadStatus): boolean {
  return (
    status === "Queued" ||
    status === "Probing" ||
    status === "Downloading" ||
    status === "Verifying"
  );
}

export function getDownloadFailureMessage(status: DownloadStatus): string | null {
  if (typeof status === "object" && status !== null && "Failed" in status) {
    return status.Failed;
  }
  return null;
}

export function formatError(err: unknown): string {
  if (typeof err === "string") return err;
  if (err instanceof Error) return err.message;
  return String(err);
}
