import type { XxmiInstallProgress } from "../types/ipc";
import { formatBytes } from "../utils/format";

export function XxmiProgress({ progress }: { progress: XxmiInstallProgress | null }) {
  const bytes = progress?.bytes ?? 0;
  const total = progress?.total ?? 0;
  const label = total > 0 ? `${formatBytes(bytes)} / ${formatBytes(total)}` : progress?.message;

  return (
    <div className="grid gap-(--space-1)">
      <div
        className="h-1.5 overflow-hidden rounded-sm bg-muted"
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={total > 0 ? total : undefined}
        aria-valuenow={total > 0 ? bytes : undefined}
      >
        {total > 0 ? (
          <div className="h-full bg-primary" style={{ width: `${Math.min(100, (bytes / total) * 100)}%` }} />
        ) : (
          <div className="h-full w-full bg-primary/60 motion-safe:animate-pulse" />
        )}
      </div>
      {label && (
        <span className="font-mono text-(length:--text-xs) text-muted-foreground tabular-nums">{label}</span>
      )}
    </div>
  );
}
