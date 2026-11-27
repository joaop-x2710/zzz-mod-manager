import { useEffect, useRef } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { t } from "../../i18n";

export type ToastTone = "info" | "warn" | "ok" | "err";

export interface ToastItem {
  id: number;
  tone: ToastTone;
  title?: string;
  text: string;
}

interface ToastStackProps {
  toasts: ToastItem[];
  onDismiss: (id: number) => void;
}

const EASE = [0.16, 1, 0.3, 1] as const;

function ToastCard({ item, onDismiss }: { item: ToastItem; onDismiss: (id: number) => void }) {
  const pausedRef = useRef(false);
  const timerRef = useRef<number | undefined>(undefined);
  const ttl = item.tone === "err" || item.tone === "warn" ? 7000 : 4800;

  useEffect(() => {
    const start = () => {
      window.clearTimeout(timerRef.current);
      timerRef.current = window.setTimeout(() => {
        if (!pausedRef.current) onDismiss(item.id);
      }, ttl);
    };
    start();
    return () => window.clearTimeout(timerRef.current);
  }, [item.id, onDismiss, ttl]);

  const pause = () => {
    pausedRef.current = true;
    window.clearTimeout(timerRef.current);
  };

  const resume = () => {
    pausedRef.current = false;
    window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => onDismiss(item.id), 2200);
  };

  const toneClass = item.tone === "info" ? "" : ` is-${item.tone}`;

  return (
    <motion.div
      layout
      className={`toast${toneClass}`}
      role={item.tone === "err" || item.tone === "warn" ? "alert" : "status"}
      initial={{ opacity: 0, y: 8, scale: 0.97 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, x: 18, transition: { duration: 0.16, ease: EASE } }}
      transition={{ duration: 0.22, ease: EASE }}
      onMouseEnter={pause}
      onMouseLeave={resume}
      onFocus={pause}
      onBlur={resume}
    >
      <span className="toast-dot" aria-hidden="true" />
      <div className="toast-content">
        {item.title && <div className="toast-title">{item.title}</div>}
        <div className="toast-msg">{item.text}</div>
      </div>
      <button
        type="button"
        className="toast-close"
        aria-label={t("action.dismiss")}
        onClick={() => onDismiss(item.id)}
      >
        <svg className="icon" viewBox="0 0 20 20" aria-hidden="true">
          <path d="M5.5 5.5 14.5 14.5M14.5 5.5 5.5 14.5" fill="none" stroke="currentColor" strokeWidth="1.8" />
        </svg>
      </button>
    </motion.div>
  );
}

export function ToastStack({ toasts, onDismiss }: ToastStackProps) {
  return (
    <div className="toasts" aria-live="polite">
      <AnimatePresence initial={false}>
        {toasts.map((item) => (
          <ToastCard key={item.id} item={item} onDismiss={onDismiss} />
        ))}
      </AnimatePresence>
    </div>
  );
}
