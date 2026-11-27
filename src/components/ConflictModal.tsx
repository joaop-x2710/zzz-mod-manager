import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { convertFileSrc } from "@tauri-apps/api/core";
import { AnimatePresence, motion } from "framer-motion";
import { t } from "../i18n";
import type { ConflictPolicy, ConflictReport, LibraryModDto } from "../types/ipc";
import { formatEpochDate } from "../utils/format";
import { Thumb } from "./Thumb";

export interface PendingConflictState {
  modId: string;
  modName: string;
  conflicts: ConflictReport[];
}

interface ConflictModalProps {
  pending: PendingConflictState | null;
  mods: LibraryModDto[];
  busy: boolean;
  onResolve: (policy: ConflictPolicy, remember: boolean) => void;
  onCancel: () => void;
}

function SwapIcon() {
  return (
    <svg className="icon" viewBox="0 0 20 20" aria-hidden="true">
      <path
        d="M3 7h13m-3.5-3.5L16 7l-3.5 3.5M17 13H4m3.5-3.5L4 13l3.5 3.5"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
      />
    </svg>
  );
}

function HashDetails({ hashes, onToggle }: { hashes: string[]; onToggle: () => void }) {
  const [open, setOpen] = useState(false);
  return (
    <details
      className="cx-hashes"
      onToggle={(e) => {
        setOpen(e.currentTarget.open);
        onToggle();
      }}
    >
      <summary>{t(open ? "conflict.hideHashes" : "conflict.showHashes")}</summary>
      <p className="tabular">
        {hashes.length === 1
          ? t("conflict.hashCountOne")
          : t("conflict.hashCount", { count: hashes.length })}
      </p>
      <ul className="cx-hash-list">
        {hashes.map((h) => (
          <li key={h}>{h}</li>
        ))}
      </ul>
    </details>
  );
}

interface CardProps {
  id: string;
  mod: LibraryModDto | undefined;
  hashes: string[];
  installed: boolean;
  onToggle: () => void;
}

function ModCard({ id, mod, hashes, installed, onToggle }: CardProps) {
  const meta = mod?.meta;
  const title = meta?.title || mod?.display_name || id;
  return (
    <article className="cx-card" role="listitem">
      {mod && (
        <div className="slide cx-preview">
          <Thumb src={mod.preview_path ? convertFileSrc(mod.preview_path) : null} alt="" fit="contain" />
          {installed && <span className="badge badge-ok">{t("conflict.installed")}</span>}
        </div>
      )}
      <h4 className="cx-card-title" title={title}>
        {title}
      </h4>
      {meta?.author && <p className="cx-by">{t("conflict.by", { author: meta.author })}</p>}
      {meta?.file_name && <p className="cx-file">{meta.file_name}</p>}
      {mod &&
        (meta?.gb_id ? (
          meta.version && (
            <p className="cx-meta tabular">{t("conflict.version", { version: meta.version })}</p>
          )
        ) : (
          // Local mods have no gb_id: no version, show the install date instead
          <p className="cx-meta tabular">
            <span>{t("conflict.localMod")}</span>
            {meta?.installed_at != null && (
              <span>{t("conflict.installedOn", { date: formatEpochDate(meta.installed_at) })}</span>
            )}
          </p>
        ))}
      <HashDetails hashes={hashes} onToggle={onToggle} />
    </article>
  );
}

export function ConflictModal({ pending, mods, busy, onResolve, onCancel }: ConflictModalProps) {
  const panelRef = useRef<HTMLDivElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const stackRef = useRef<HTMLDivElement>(null);
  const backdropRef = useRef<HTMLDivElement>(null);
  const rightRef = useRef<HTMLDivElement>(null);
  const swapTimer = useRef(0);
  const ghosts = useRef<HTMLElement[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [choice, setChoice] = useState<ConflictPolicy>("Replace");
  const [animating, setAnimating] = useState(false);
  const locked = busy || animating;
  const titleId = useId();
  const subId = useId();
  const labelLId = useId();
  const labelRId = useId();
  const open = pending !== null;

  const updateFade = () => {
    const s = stackRef.current;
    setHasMore(!!s && s.scrollTop + s.clientHeight < s.scrollHeight - 2);
  };

  useLayoutEffect(updateFade, [pending]);

  // Initial focus on Cancel, then give focus back to whatever opened the modal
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

  // Swap ghosts stay in place until the parent finishes; drop them if the modal is still open after
  useEffect(() => {
    if (busy) return;
    window.clearTimeout(swapTimer.current);
    setAnimating(false);
    ghosts.current.forEach((g) => g.remove());
    ghosts.current = [];
    panelRef.current?.querySelectorAll<HTMLElement>(".cx-card").forEach((c) => (c.style.visibility = ""));
  }, [busy, pending]);

  useEffect(() => () => window.clearTimeout(swapTimer.current), []);

  useEffect(() => {
    if (!open) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        if (!locked) onCancel();
        return;
      }
      const panel = panelRef.current;
      if (e.key !== "Tab" || !panel) return;
      const f = [...panel.querySelectorAll<HTMLElement>("button:not(:disabled), summary")];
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
  }, [open, locked, onCancel]);

  const target = pending ? mods.find((m) => m.id === pending.modId) : undefined;
  const targetName = target?.meta?.title || target?.display_name || pending?.modName || "";
  const count = pending?.conflicts.length ?? 0;
  const allHashes = pending ? [...new Set(pending.conflicts.flatMap((c) => c.hashes))] : [];
  const resolve = (policy: ConflictPolicy) => {
    setChoice(policy);
    onResolve(policy, false);
  };
  // FLIP swap: clones of the first visible stack card and the new card fly to each other's
  // place (fixed ghosts, so the scrolling stack does not clip them), then the real swap runs
  const swap = () => {
    const stack = stackRef.current;
    const backdrop = backdropRef.current;
    const right = rightRef.current?.querySelector<HTMLElement>(".cx-card");
    const top = stack?.getBoundingClientRect().top ?? 0;
    const from = stack
      ? [...stack.querySelectorAll<HTMLElement>(".cx-card")].find((c) => c.getBoundingClientRect().bottom > top + 1)
      : undefined;
    if (!backdrop || !right || !from || matchMedia("(prefers-reduced-motion: reduce)").matches) {
      resolve("Replace");
      return;
    }
    setChoice("Replace");
    setAnimating(true);
    panelRef.current?.focus();
    const a = from.getBoundingClientRect();
    const b = right.getBoundingClientRect();
    const easing = getComputedStyle(from).getPropertyValue("--ease-in-out").trim() || "ease-in-out";
    let finished = false;
    const done = () => {
      if (finished) return;
      finished = true;
      window.clearTimeout(swapTimer.current);
      onResolve("Replace", false);
    };
    const fly = (card: HTMLElement, r: DOMRect, dx: number, dy: number) => {
      const g = card.cloneNode(true) as HTMLElement;
      g.removeAttribute("role");
      g.setAttribute("aria-hidden", "true");
      Object.assign(g.style, {
        position: "fixed",
        left: `${r.left}px`,
        top: `${r.top}px`,
        width: `${r.width}px`,
        margin: "0",
        zIndex: "1",
        pointerEvents: "none",
        borderColor: getComputedStyle(card).borderColor,
      });
      backdrop.append(g);
      ghosts.current.push(g);
      card.style.visibility = "hidden";
      return g.animate(
        [{ transform: "none" }, { opacity: 0.7, offset: 0.5 }, { transform: `translate(${dx}px, ${dy}px)` }],
        { duration: 500, easing, fill: "forwards" },
      );
    };
    fly(from, a, b.left - a.left, b.top - a.top);
    fly(right, b, a.left - b.left, a.top - b.top).onfinish = done;
    swapTimer.current = window.setTimeout(done, 700);
  };
  const spinner = <span className="cx-spin" aria-hidden="true" />;
  const swapping = busy && choice === "Replace";

  return (
    <AnimatePresence>
      {pending && (
        <motion.div
          key="conflict-modal"
          ref={backdropRef}
          className="modal-backdrop cx-backdrop"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
          onClick={(e) => {
            if (e.target === e.currentTarget && !locked) onCancel();
          }}
        >
          <motion.div
            ref={panelRef}
            className={`cx${animating ? " is-swapping" : ""}`}
            role="dialog"
            aria-modal="true"
            aria-labelledby={titleId}
            aria-describedby={subId}
            aria-busy={busy}
            tabIndex={-1}
            initial={{ opacity: 0, scale: 0.97 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.97 }}
            transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
          >
        <header className="cx-head">
          <Thumb
            src={target?.preview_path ? convertFileSrc(target.preview_path) : null}
            alt=""
            className="cx-avatar"
            eager
          />
          <h2 className="cx-title" id={titleId}>
            {count === 1
              ? t("conflict.titleOne", { name: targetName })
              : t("conflict.title", { name: targetName, count })}
          </h2>
          <p className="cx-sub" id={subId}>
            {t("conflict.subtitle")}
          </p>
        </header>

        <div className="cx-body">
          <h3 className="cx-label cx-label-l" id={labelLId}>
            {t("conflict.activeNow")}
            <span className="num tabular">{count}</span>
          </h3>
          <h3 className="cx-label cx-label-r" id={labelRId}>
            {t("conflict.activating")}
          </h3>
          <div
            ref={stackRef}
            className={`cx-stack${hasMore ? " has-more" : ""}`}
            role="list"
            aria-labelledby={labelLId}
            onScroll={updateFade}
          >
            {pending.conflicts.map((c) => (
              <ModCard
                key={c.mod_id}
                id={c.mod_id}
                mod={mods.find((m) => m.id === c.mod_id)}
                hashes={c.hashes}
                installed
                onToggle={updateFade}
              />
            ))}
          </div>
          <button
            type="button"
            className="btn cx-swap"
            onClick={swap}
            disabled={locked}
            aria-label={t("conflict.swap")}
          >
            <SwapIcon />
          </button>
          <div ref={rightRef} className="cx-right" role="list" aria-labelledby={labelRId}>
            <ModCard
              id={pending.modId}
              mod={target}
              hashes={allHashes}
              installed={false}
              onToggle={updateFade}
            />
          </div>
        </div>

        <footer className="cx-foot">
          <button ref={cancelRef} type="button" className="btn btn-ghost" onClick={onCancel} disabled={locked}>
            {t("conflict.cancel")}
          </button>
          <span className="spacer" />
          <button
            type="button"
            className="btn cx-keep"
            onClick={() => resolve("KeepBoth")}
            disabled={locked}
          >
            {busy && !swapping ? (
              spinner
            ) : (
              <svg className="icon" viewBox="0 0 20 20" aria-hidden="true">
                <path d="M10 2.5 18.5 17.5h-17Z" fill="none" stroke="currentColor" strokeWidth="2" />
                <path d="M10 8v4.5m0 1.5v1.5" stroke="currentColor" strokeWidth="2" />
              </svg>
            )}
            {t("conflict.keepBoth")}
          </button>
          <button type="button" className="btn-primary" onClick={swap} disabled={locked}>
            {swapping ? spinner : <SwapIcon />}
            <span>{t(swapping ? "conflict.swapping" : "conflict.swap")}</span>
          </button>
        </footer>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
