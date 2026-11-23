import { useId } from "react";
import { t } from "../i18n";
import type { ModProfile } from "../types/ipc";
import { FileChecklist } from "./FileChecklist";
import { useDialog } from "./useDialog";

interface DownloadFilesModalProps {
  /** Open while non-null. */
  profile: ModProfile | null;
  modsDirExists: boolean;
  queuedFileIds: Set<number>;
  onConfirm: (fileIds: number[]) => void;
  onCancel: () => void;
}

export function DownloadFilesModal({
  profile,
  modsDirExists,
  queuedFileIds,
  onConfirm,
  onCancel,
}: DownloadFilesModalProps) {
  const { panelRef, cancelRef } = useDialog(profile !== null, false, onCancel);
  const titleId = useId();
  const subId = useId();

  if (!profile) return null;
  const only = profile.files.length === 1 ? profile.files[0] : null;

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
        aria-describedby={subId}
        tabIndex={-1}
      >
        <header className="cx-head cx-head-plain">
          <h2 className="cx-title" id={titleId}>
            {t("download.title")}
          </h2>
          <p className="cx-sub" id={subId}>
            {profile.name}
          </p>
        </header>
        <div className="cx-scroll">
          <FileChecklist
            files={profile.files}
            preselectedIds={only && !queuedFileIds.has(only.id) ? [only.id] : []}
            actionLabel={(count) => t("profile.downloadSelected", { count })}
            disabled={!modsDirExists}
            lockedIds={queuedFileIds}
            tagFor={(file) => (queuedFileIds.has(file.id) ? t("profile.downloading") : null)}
            showTotal
            onConfirm={onConfirm}
          />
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
