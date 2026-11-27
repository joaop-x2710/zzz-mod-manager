import { useRef } from "react";
import { t } from "../i18n";
import type { LibraryModDto } from "../types/ipc";
import { Button } from "./ui/button";
import { Dialog, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "./ui/dialog";

interface DeleteModModalProps {
  mod: LibraryModDto | null;
  busy: boolean;
  error: string | null;
  onConfirm: () => void;
  onCancel: () => void;
}

export function DeleteModModal({ mod, busy, error, onConfirm, onCancel }: DeleteModModalProps) {
  const cancelRef = useRef<HTMLButtonElement>(null);

  return (
    <Dialog
      open={mod !== null}
      busy={busy}
      onCancel={onCancel}
      className="w-[min(28rem,100%)]"
      role="alertdialog"
      aria-busy={busy}
      onOpenAutoFocus={(e) => {
        e.preventDefault();
        cancelRef.current?.focus();
      }}
    >
      {mod && (
        <>
          <DialogHeader>
            <DialogTitle>{t("delete.title", { title: mod.meta?.title || mod.display_name })}</DialogTitle>
            <DialogDescription>{t("delete.body")}</DialogDescription>
          </DialogHeader>
          <p
            className="px-(--space-5) pb-(--space-3) text-(length:--text-sm) text-destructive wrap-anywhere empty:p-0"
            role="alert"
            aria-live="assertive"
          >
            {error}
          </p>
          <DialogFooter>
            <Button ref={cancelRef} variant="ghost" onClick={onCancel} disabled={busy}>
              {t("action.cancel")}
            </Button>
            <span className="flex-1" />
            <Button variant="destructive" onClick={onConfirm} disabled={busy}>
              {busy && <span className="cx-spin" aria-hidden="true" />}
              {t(busy ? "delete.deleting" : "delete.confirm")}
            </Button>
          </DialogFooter>
        </>
      )}
    </Dialog>
  );
}
