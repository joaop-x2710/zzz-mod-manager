import { useState, type ReactNode } from "react";
import { t } from "../i18n";
import type { GbRemoteFile } from "../types/ipc";
import { formatBytes, formatEpochDate } from "../utils/format";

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
    <div className="file-check">
      {files.length > 1 && (
        <label className="file-check-all">
          <input
            type="checkbox"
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
      <ul className="profile-files-list">
        {files.map((file) => {
          const locked = lockedIds?.has(file.id) ?? false;
          const tag = tagFor?.(file);
          return (
            <li
              key={file.id}
              className="profile-file-row file-check-item"
              // The whole row toggles, except the checkbox itself and the details block
              onClick={(e) => {
                if (inert || locked || (e.target as HTMLElement).closest("details, input")) return;
                toggle(file.id, !checked.has(file.id));
              }}
            >
              <div className="profile-file-info">
                <div className="file-check-row">
                  <input
                    type="checkbox"
                    checked={!locked && checked.has(file.id)}
                    disabled={inert || locked}
                    aria-label={file.name}
                    onChange={(e) => toggle(file.id, e.target.checked)}
                  />
                  <span className="profile-file-name">{file.name}</span>
                  {tag && <span className="badge badge-accent">{tag}</span>}
                </div>
                <div className="profile-file-meta tabular">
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
      <div className="file-check-foot">
        {showTotal && (
          <span className="file-check-total tabular" aria-live="polite">
            {t("files.total", {
              size: formatBytes(
                selectable.reduce((sum, f) => (checked.has(f.id) ? sum + f.size : sum), 0),
              ),
            })}
          </span>
        )}
        <button
          type="button"
          className="btn-primary"
          disabled={inert || selected.length === 0}
          onClick={() => onConfirm(selected)}
        >
          {busy && <span className="cx-spin" aria-hidden="true" />}
          {actionLabel(selected.length)}
        </button>
      </div>
    </div>
  );
}
