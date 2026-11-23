import { useId } from "react";
import { t } from "../i18n";
import type { LibraryModDto } from "../types/ipc";
import { useDialog } from "./useDialog";

interface DeleteModModalProps {
  mod: LibraryModDto | null;
  busy: boolean;
  error: string | null;
  onConfirm: () => void;
  onCancel: () => void;
}

export function DeleteModModal({ mod, busy, error, onConfirm, onCancel }: DeleteModModalProps) {
  const { panelRef, cancelRef } = useDialog(mod !== null, busy, onCancel);
  const titleId = useId();
  const bodyId = useId();
  if (!mod) return null;

  return (
    <div
      className="modal-backdrop cx-backdrop"
      onClick={(e) => {
        if (e.target === e.currentTarget && !busy) onCancel();
      }}
    >
      <div
        ref={panelRef}
        className="cx cx-small"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={bodyId}
        aria-busy={busy}
        tabIndex={-1}
      >
        <header className="cx-head cx-head-plain">
          <h2 className="cx-title" id={titleId}>
            {t("delete.title", { title: mod.meta?.title || mod.display_name })}
          </h2>
          <p className="cx-sub" id={bodyId}>
            {t("delete.body")}
          </p>
        </header>
        <p className="modal-error" role="alert" aria-live="assertive">
          {error}
        </p>
        <footer className="cx-foot">
          <button ref={cancelRef} type="button" className="btn btn-ghost" onClick={onCancel} disabled={busy}>
            {t("action.cancel")}
          </button>
          <span className="spacer" />
          <button type="button" className="btn btn-destructive" onClick={onConfirm} disabled={busy}>
            {busy && <span className="cx-spin" aria-hidden="true" />}
            {t(busy ? "delete.deleting" : "delete.confirm")}
          </button>
        </footer>
      </div>
    </div>
  );
}
