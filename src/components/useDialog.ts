import { useEffect, useRef } from "react";

// Same behavior as ConflictModal: focus Cancel on open, restore focus on close,
// Esc cancels unless busy, Tab wraps inside the panel.
export function useDialog(open: boolean, busy: boolean, onCancel: () => void) {
  const panelRef = useRef<HTMLDivElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const previous = document.activeElement as HTMLElement | null;
    cancelRef.current?.focus();
    return () => previous?.focus();
  }, [open]);

  // Disabled buttons drop focus; keep it inside the dialog while busy
  useEffect(() => {
    if (busy) panelRef.current?.focus();
  }, [busy]);

  useEffect(() => {
    if (!open) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        if (!busy) onCancel();
        return;
      }
      const panel = panelRef.current;
      if (e.key !== "Tab" || !panel) return;
      const f = [
        ...panel.querySelectorAll<HTMLElement>("button:not(:disabled), input:not(:disabled), summary"),
      ];
      if (!f.length) {
        e.preventDefault();
        return;
      }
      const first = f[0];
      const last = f[f.length - 1];
      const inside = panel.contains(document.activeElement);
      if (e.shiftKey && (document.activeElement === first || !inside)) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && (document.activeElement === last || !inside)) {
        e.preventDefault();
        first.focus();
      }
    };
    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
  }, [open, busy, onCancel]);

  return { panelRef, cancelRef };
}
