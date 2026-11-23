import { useEffect, useId, useState } from "react";
import { t } from "../i18n";
import { gbProfile } from "../api/tauri";
import type { LibraryModDto, ModProfile } from "../types/ipc";
import { formatError } from "../utils/format";
import { FileChecklist } from "./FileChecklist";
import { useDialog } from "./useDialog";

interface ReinstallModalProps {
  mod: LibraryModDto | null;
  modsDirExists: boolean;
  onConfirm: (mod: LibraryModDto, profile: ModProfile, fileIds: number[]) => void;
  onCancel: () => void;
}

export function ReinstallModal({ mod, modsDirExists, onConfirm, onCancel }: ReinstallModalProps) {
  const { panelRef, cancelRef } = useDialog(mod !== null, false, onCancel);
  const [profile, setProfile] = useState<ModProfile | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const titleId = useId();
  const gbId = mod?.meta?.gb_id ?? null;

  useEffect(() => {
    setProfile(null);
    setError(null);
    if (gbId === null) return;
    let stale = false;
    gbProfile(gbId)
      .then((p) => !stale && setProfile(p))
      .catch((err) => !stale && setError(formatError(err)));
    return () => {
      stale = true;
    };
  }, [gbId, attempt]);

  if (!mod) return null;
  const installedId = mod.meta?.file_id ?? null;

  return (
    <div
      className="modal-backdrop cx-backdrop"
      onClick={(e) => {
        if (e.target === e.currentTarget) onCancel();
      }}
    >
      <div
        ref={panelRef}
        className="cx"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-busy={!profile && !error}
        tabIndex={-1}
      >
        <header className="cx-head cx-head-plain">
          <h2 className="cx-title" id={titleId}>
            {t("reinstall.title", { title: mod.meta?.title || mod.display_name })}
          </h2>
        </header>
        <div className="cx-scroll" aria-live="polite">
          {error ? (
            <div className="modal-error-box" role="alert">
              <p className="modal-error">{error}</p>
              <button type="button" className="btn btn-sm" onClick={() => setAttempt((n) => n + 1)}>
                {t("reinstall.retry")}
              </button>
            </div>
          ) : !profile ? (
            <div className="sk-list" aria-label={t("reinstall.loading")} role="status">
              <span className="sk-line" />
              <span className="sk-line short" />
              <span className="sk-line" />
            </div>
          ) : (
            <FileChecklist
              files={profile.files}
              preselectedIds={installedId !== null ? [installedId] : []}
              actionLabel={(count) => t("reinstall.action", { count })}
              disabled={!modsDirExists}
              tagFor={(file) => (file.id === installedId ? t("files.installed") : null)}
              notice={<p className="inline-warn">{t("reinstall.notice")}</p>}
              onConfirm={(ids) => onConfirm(mod, profile, ids)}
            />
          )}
        </div>
        <footer className="cx-foot">
          <button ref={cancelRef} type="button" className="btn btn-ghost" onClick={onCancel}>
            {t("action.cancel")}
          </button>
        </footer>
      </div>
    </div>
  );
}
