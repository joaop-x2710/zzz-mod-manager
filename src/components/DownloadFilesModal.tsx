import { useId } from "react";
import { AnimatePresence, motion } from "framer-motion";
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

  const only = profile && profile.files.length === 1 ? profile.files[0] : null;

  return (
    <AnimatePresence>
      {profile && (
        <motion.div
          key="download-files-modal"
          className="modal-backdrop cx-backdrop"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
          onClick={(e) => {
            if (e.target === e.currentTarget) onCancel();
          }}
        >
          <motion.div
            ref={panelRef}
            className="cx"
            role="dialog"
            aria-modal="true"
            aria-labelledby={titleId}
            aria-describedby={subId}
            tabIndex={-1}
            initial={{ opacity: 0, scale: 0.97 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.97 }}
            transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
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
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
