import { useEffect, useState } from "react";
import { t } from "../i18n";
import type { ConflictPolicy, ConflictReport } from "../types/ipc";

export interface PendingConflictState {
  modId: string;
  modName: string;
  conflicts: ConflictReport[];
}

interface ConflictModalProps {
  pending: PendingConflictState | null;
  busy: boolean;
  onResolve: (policy: ConflictPolicy, remember: boolean) => void;
  onCancel: () => void;
}

export function ConflictModal({ pending, busy, onResolve, onCancel }: ConflictModalProps) {
  const [remember, setRemember] = useState(false);

  useEffect(() => {
    setRemember(false);
  }, [pending?.modId]);

  useEffect(() => {
    if (!pending) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !busy) {
        onCancel();
      }
    };
    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
  }, [pending, busy, onCancel]);

  if (!pending) return null;

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={t("conflict.title")}
      onClick={() => {
        if (!busy) onCancel();
      }}
    >
      <div className="modal-panel" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h2 className="tactical-heading modal-title modal-title-warn">
            {t("conflict.title")}
          </h2>
          <button
            type="button"
            className="action-btn"
            onClick={onCancel}
            disabled={busy}
            aria-disabled={busy ? "true" : undefined}
          >
            {t("conflict.cancel")}
          </button>
        </div>

        <div className="modal-body">
          <p className="modal-copy">
            {t("conflict.subtitle", { name: pending.modName })}
          </p>

          <ul className="conflict-list">
            {pending.conflicts.map((c) => (
              <li key={c.mod_id} className="conflict-item">
                <div className="conflict-mod-id">{c.mod_id}</div>
                <div className="conflict-hashes tabular">
                  {t("library.conflictHashes", { count: c.hashes.length })}:{" "}
                  <span className="mono-cell">{c.hashes.join(", ")}</span>
                </div>
              </li>
            ))}
          </ul>

          <label className="checkbox-row">
            <input
              type="checkbox"
              checked={remember}
              onChange={(e) => setRemember(e.target.checked)}
              disabled={busy}
            />
            <span>{t("conflict.remember")}</span>
          </label>
        </div>

        <div className="modal-footer">
          <button
            type="button"
            className="action-btn"
            onClick={onCancel}
            disabled={busy}
            aria-disabled={busy ? "true" : undefined}
          >
            {t("conflict.cancel")}
          </button>
          <button
            type="button"
            className="action-btn"
            onClick={() => onResolve("KeepBoth", remember)}
            disabled={busy}
            aria-disabled={busy ? "true" : undefined}
          >
            {t("conflict.keepBoth")}
          </button>
          <button
            type="button"
            className="btn-primary"
            onClick={() => onResolve("Replace", remember)}
            disabled={busy}
            aria-disabled={busy ? "true" : undefined}
          >
            {t("conflict.replace")}
          </button>
        </div>
      </div>
    </div>
  );
}
