import { useRef } from "react";
import { t } from "../i18n";
import type { ModProfile } from "../types/ipc";
import { FileChecklist } from "./FileChecklist";
import { Button } from "./ui/button";
import { Dialog, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "./ui/dialog";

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
  const cancelRef = useRef<HTMLButtonElement>(null);

  const only = profile && profile.files.length === 1 ? profile.files[0] : null;

  return (
    <Dialog
      open={profile !== null}
      onCancel={onCancel}
      onOpenAutoFocus={(e) => {
        e.preventDefault();
        cancelRef.current?.focus();
      }}
    >
      {profile && (
        <>
          <DialogHeader>
            <DialogTitle>{t("download.title")}</DialogTitle>
            <DialogDescription>{profile.name}</DialogDescription>
          </DialogHeader>
          <div className="min-h-0 overflow-y-auto px-(--space-5) py-(--space-4)">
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
          <DialogFooter>
            <Button ref={cancelRef} variant="ghost" onClick={onCancel}>
              {t("action.cancel")}
            </Button>
          </DialogFooter>
        </>
      )}
    </Dialog>
  );
}
