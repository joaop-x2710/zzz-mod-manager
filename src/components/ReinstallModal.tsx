import { useEffect, useRef, useState } from "react";
import { t } from "../i18n";
import { gbProfile } from "../api/tauri";
import type { LibraryModDto, ModProfile } from "../types/ipc";
import { formatError } from "../utils/format";
import { FileChecklist } from "./FileChecklist";
import { Button } from "./ui/button";
import { Dialog, DialogFooter, DialogHeader, DialogTitle } from "./ui/dialog";

interface ReinstallModalProps {
  mod: LibraryModDto | null;
  modsDirExists: boolean;
  onConfirm: (mod: LibraryModDto, profile: ModProfile, fileIds: number[]) => void;
  onCancel: () => void;
}

export function ReinstallModal({ mod, modsDirExists, onConfirm, onCancel }: ReinstallModalProps) {
  const cancelRef = useRef<HTMLButtonElement>(null);
  const [profile, setProfile] = useState<ModProfile | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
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

  const installedId = mod?.meta?.file_id ?? null;

  return (
    <Dialog
      open={mod !== null}
      onCancel={onCancel}
      aria-busy={!profile && !error}
      aria-describedby={undefined}
      onOpenAutoFocus={(e) => {
        e.preventDefault();
        cancelRef.current?.focus();
      }}
    >
      {mod && (
        <>
          <DialogHeader>
            <DialogTitle>{t("reinstall.title", { title: mod.meta?.title || mod.display_name })}</DialogTitle>
          </DialogHeader>
          <div className="min-h-0 overflow-y-auto px-(--space-5) py-(--space-4)" aria-live="polite">
            {error ? (
              <div className="grid justify-items-start gap-(--space-3)" role="alert">
                <p className="text-(length:--text-sm) text-destructive wrap-anywhere">{error}</p>
                <Button variant="outline" size="sm" onClick={() => setAttempt((n) => n + 1)}>
                  {t("reinstall.retry")}
                </Button>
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
