import { useState, type ReactNode } from "react";
import { t } from "../i18n";
import type { GbRemoteFile } from "../types/ipc";
import { formatBytes, formatEpochDate } from "../utils/format";
import { Badge } from "./ui/badge";
import { Button } from "./ui/button";

const checkbox = "size-4 flex-none accent-primary";

interface FileChecklistProps {
  files: GbRemoteFile[];
  preselectedIds?: number[];
  actionLabel: (count: number) => string;
  busy?: boolean;
  /** Whole list read-only, e.g. no mods folder yet. */
  disabled?: boolean;
  /** Files that can no longer be picked (already queued); shown with their tag. */
  lockedIds?: Set<number>;
  tagFor?: (file: GbRemoteFile) => string | null;
  notice?: ReactNode;
  /** Shows the combined size of the checked files next to the action. */
  showTotal?: boolean;
  onConfirm: (ids: number[]) => void;
}

// Parents reset the selection with `key`, so it is only seeded on mount.
export function FileChecklist({
  files,
  preselectedIds = [],
  actionLabel,
  busy = false,
  disabled = false,
  lockedIds,
  tagFor,
  notice,
  showTotal = false,
  onConfirm,
}: FileChecklistProps) {
  const [checked, setChecked] = useState<Set<number>>(() => new Set(preselectedIds));
  const selectable = files.filter((f) => !lockedIds?.has(f.id));
  const selected = selectable.filter((f) => checked.has(f.id)).map((f) => f.id);
  const allOn = selectable.length > 0 && selected.length === selectable.length;
  const inert = disabled || busy;

  const toggle = (id: number, on: boolean) =>
    setChecked((prev) => {
      const next = new Set(prev);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });

  return (
    <div className="grid gap-(--space-3)">
      {files.length > 1 && (
        <label className="flex min-w-0 cursor-pointer items-center gap-(--space-2) text-(length:--text-sm) font-semibold">
          <input
            type="checkbox"
            className={checkbox}
            checked={allOn}
            disabled={inert || selectable.length === 0}
            ref={(el) => {
              if (el) el.indeterminate = selected.length > 0 && !allOn;
            }}
            onChange={() => setChecked(allOn ? new Set() : new Set(selectable.map((f) => f.id)))}
          />
          {t("files.selectAll")}
        </label>
      )}
      <ul className="flex flex-col overflow-hidden rounded-md border border-border bg-background">
        {files.map((file) => {
          const locked = lockedIds?.has(file.id) ?? false;
          const tag = tagFor?.(file);
          return (
            <li
              key={file.id}
              className="flex cursor-pointer items-center justify-between gap-(--space-3) border-b border-border px-3.5 py-3 [transition:background-color_var(--dur)_var(--ease),border-color_var(--dur)_var(--ease)] last:border-b-0 has-[input:checked]:bg-[oklch(0.951_0.21_116.3/0.035)] has-[input:disabled]:cursor-default has-[input:disabled]:opacity-70 hover:not-has-[input:disabled]:bg-accent"
              // The whole row toggles, except the checkbox itself and the details block
              onClick={(e) => {
                if (inert || locked || (e.target as HTMLElement).closest("details, input")) return;
                toggle(file.id, !checked.has(file.id));
              }}
            >
              <div className="min-w-0 flex-1">
                <div className="flex min-w-0 cursor-pointer items-center gap-(--space-2)">
                  <input
                    type="checkbox"
                    className={checkbox}
                    checked={!locked && checked.has(file.id)}
                    disabled={inert || locked}
                    aria-label={file.name}
                    onChange={(e) => toggle(file.id, e.target.checked)}
                  />
                  <span className="min-w-0 flex-1 font-mono text-(length:--text-sm) font-medium break-all text-foreground">{file.name}</span>
                  {tag && <Badge variant="accent">{tag}</Badge>}
                </div>
                <div className="ms-[calc(1rem+var(--space-2))] mt-(--space-1) flex flex-wrap gap-(--space-3) text-(length:--text-xs) text-muted-foreground tabular-nums">
                  <span>{formatBytes(file.size)}</span>
                  <span>{formatEpochDate(file.date_added)}</span>
                </div>
                {(file.md5 || file.description) && (
                  <details className="cx-hashes file-details">
                    <summary>{t("files.details")}</summary>
                    {file.description && <p className="file-details-desc">{file.description}</p>}
                    {file.md5 && <p className="mono-cell">{t("profile.md5", { hash: file.md5 })}</p>}
                  </details>
                )}
              </div>
            </li>
          );
        })}
      </ul>
      {notice}
      <div className="flex items-center justify-end gap-(--space-3)">
        {showTotal && (
          <span className="me-auto text-(length:--text-sm) text-muted-foreground tabular-nums" aria-live="polite">
            {t("files.total", {
              size: formatBytes(
                selectable.reduce((sum, f) => (checked.has(f.id) ? sum + f.size : sum), 0),
              ),
            })}
          </span>
        )}
        <Button
          disabled={inert || selected.length === 0}
          onClick={() => onConfirm(selected)}
        >
          {busy && <span className="cx-spin" aria-hidden="true" />}
          {actionLabel(selected.length)}
        </Button>
      </div>
    </div>
  );
}
