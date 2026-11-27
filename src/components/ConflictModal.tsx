import { useEffect, useId, useRef, useState } from "react";
import { convertFileSrc } from "@tauri-apps/api/core";
import { t } from "../i18n";
import { cn } from "../lib/utils";
import type { ConflictPolicy, ConflictReport, LibraryModDto } from "../types/ipc";
import { formatEpochDate } from "../utils/format";
import { Thumb } from "./Thumb";
import { Badge } from "./ui/badge";
import { Button } from "./ui/button";
import { Dialog, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "./ui/dialog";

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
      <ul className="grid gap-(--space-1) rounded-sm border border-border bg-card p-(--space-2) font-mono text-warning wrap-anywhere">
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

// .cx-card and .cx-preview are hooks for the swap code and the child selectors below
function ModCard({ id, mod, hashes, installed, onToggle }: CardProps) {
  const meta = mod?.meta;
  const title = meta?.title || mod?.display_name || id;
  return (
    <article
      className={cn(
        "cx-card grid gap-1 overflow-hidden rounded-(--radius) border bg-background pb-(--space-3) [&>:first-child:not(.cx-preview)]:mt-(--space-3) [&>:not(.cx-preview)]:mx-(--space-3) [&>:not(.cx-preview)]:min-w-0",
        // Only the incoming card (right column) is not installed yet
        installed ? "border-border" : "border-[oklch(0.951_0.21_116.3/0.45)]",
      )}
      role="listitem"
    >
      {mod && (
        <div className="slide cx-preview mb-(--space-1) border-b border-border">
          <Thumb src={mod.preview_path ? convertFileSrc(mod.preview_path) : null} alt="" fit="contain" />
          {installed && (
            <Badge
              variant="ok"
              className="absolute top-(--space-2) start-(--space-2) z-1 bg-[oklch(0.145_0.004_115/0.78)] backdrop-blur-[8px]"
            >
              {t("conflict.installed")}
            </Badge>
          )}
        </div>
      )}
      <h4
        className="line-clamp-2 text-(length:--text-md) leading-[1.3] font-semibold text-foreground wrap-anywhere"
        title={title}
      >
        {title}
      </h4>
      {meta?.author && (
        <p className="text-(length:--text-xs) text-muted-foreground">{t("conflict.by", { author: meta.author })}</p>
      )}
      {meta?.file_name && (
        <p className="font-mono text-(length:--text-xs) text-(color:--subtle-foreground) wrap-anywhere">
          {meta.file_name}
        </p>
      )}
      {mod &&
        (meta?.gb_id ? (
          meta.version && (
            <p className={metaLine}>{t("conflict.version", { version: meta.version })}</p>
          )
        ) : (
          // Local mods have no gb_id: no version, show the install date instead
          <p className={metaLine}>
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

const metaLine =
  "flex flex-wrap items-center gap-x-(--space-3) gap-y-(--space-1) text-(length:--text-xs) text-muted-foreground tabular-nums";
const label = "flex items-center gap-(--space-2) text-(length:--text-sm) font-medium text-muted-foreground";

export function ConflictModal({ pending, mods, busy, onResolve, onCancel }: ConflictModalProps) {
  const panelRef = useRef<HTMLDivElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const stackRef = useRef<HTMLDivElement>(null);
  const rightRef = useRef<HTMLDivElement>(null);
  const swapTimer = useRef(0);
  const ghosts = useRef<HTMLElement[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [choice, setChoice] = useState<ConflictPolicy>("Replace");
  const [animating, setAnimating] = useState(false);
  const locked = busy || animating;
  const labelLId = useId();
  const labelRId = useId();

  const updateFade = () => {
    const s = stackRef.current;
    setHasMore(!!s && s.scrollTop + s.clientHeight < s.scrollHeight - 2);
  };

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
    // The overlay: fixed and full screen, so the ghosts are not clipped by the panel
    const backdrop = panelRef.current?.parentElement;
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
    <Dialog
      ref={panelRef}
      open={pending !== null}
      busy={locked}
      onCancel={onCancel}
      aria-busy={busy}
      onOpenAutoFocus={(e) => {
        e.preventDefault();
        cancelRef.current?.focus();
      }}
    >
      {pending && (
        <>
          <DialogHeader className="grid-cols-[auto_minmax(0,1fr)]">
            <Thumb
              src={target?.preview_path ? convertFileSrc(target.preview_path) : null}
              alt=""
              className="cx-avatar row-span-2 size-11 rounded-md border border-(color:--border-strong)"
              eager
            />
            <DialogTitle>
              {count === 1
                ? t("conflict.titleOne", { name: targetName })
                : t("conflict.title", { name: targetName, count })}
            </DialogTitle>
            <DialogDescription>{t("conflict.subtitle")}</DialogDescription>
          </DialogHeader>

          <div className="grid min-h-0 grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] grid-rows-[max-content_max-content] items-start gap-x-(--space-4) gap-y-(--space-2) overflow-y-auto px-(--space-5) pt-(--space-4) pb-(--space-5) [grid-template-areas:'l-label_._r-label'_'left_swap_right'] max-md:grid-cols-[minmax(0,1fr)] max-md:grid-rows-[repeat(5,max-content)] max-md:px-(--space-4) max-md:[grid-template-areas:'l-label'_'left'_'swap'_'r-label'_'right']">
            <h3 className={cn(label, "[grid-area:l-label]")} id={labelLId}>
              {t("conflict.activeNow")}
              <span className="rounded-sm border border-[oklch(0.78_0.15_65/0.28)] bg-[oklch(0.78_0.15_65/0.12)] px-1.5 font-mono text-[0.6875rem] text-warning tabular-nums">
                {count}
              </span>
            </h3>
            <h3 className={cn(label, "[grid-area:r-label]")} id={labelRId}>
              {t("conflict.activating")}
            </h3>
            <div
              // Callback ref: the portal mounts after this commit, so measure the fade once the node exists
              ref={(el) => {
                stackRef.current = el;
                if (el) updateFade();
              }}
              className={cn(
                "grid max-h-[min(30rem,100dvh_-_20rem)] gap-(--space-3) overflow-y-auto overscroll-contain py-[2px] pr-(--space-1) pl-[2px] [scrollbar-gutter:stable] [scrollbar-width:thin] [grid-area:left] max-md:max-h-[22rem]",
                // Swap animation: the moving cards are fixed ghosts, the rest of the stack fades
                "motion-safe:*:[transition:transform_500ms_var(--ease-in-out),opacity_250ms_var(--ease-in-out)]",
                hasMore && "[mask-image:linear-gradient(to_bottom,black_calc(100%_-_7rem),transparent)]",
                animating && "*:opacity-0",
              )}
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
            <Button
              variant="outline"
              className={cn(
                "w-(--control-lg) min-h-(--control-lg) self-center rounded-full p-0 text-primary [grid-area:swap] hover:border-[oklch(0.951_0.21_116.3/0.5)] max-md:justify-self-center max-md:rotate-90",
                "motion-safe:[&_.icon]:[transition:transform_500ms_var(--ease-in-out),opacity_250ms_var(--ease-in-out)]",
                animating && "[&_.icon]:[transform:rotate(180deg)]",
              )}
              onClick={swap}
              disabled={locked}
              aria-label={t("conflict.swap")}
            >
              <SwapIcon />
            </Button>
            <div
              ref={rightRef}
              className="grid overflow-hidden py-[2px] pr-(--space-1) pl-[2px] [scrollbar-gutter:stable] [scrollbar-width:thin] [grid-area:right]"
              role="list"
              aria-labelledby={labelRId}
            >
              <ModCard
                id={pending.modId}
                mod={target}
                hashes={allHashes}
                installed={false}
                onToggle={updateFade}
              />
            </div>
          </div>

          <DialogFooter>
            <Button ref={cancelRef} variant="ghost" onClick={onCancel} disabled={locked}>
              {t("conflict.cancel")}
            </Button>
            <span className="flex-1" />
            <Button
              variant="outline"
              className="border-[oklch(0.78_0.15_65/0.3)] bg-[oklch(0.78_0.15_65/0.06)] text-warning hover:border-[oklch(0.78_0.15_65/0.5)] hover:bg-[oklch(0.78_0.15_65/0.12)]"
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
            </Button>
            <Button onClick={swap} disabled={locked}>
              {swapping ? spinner : <SwapIcon />}
              <span>{t(swapping ? "conflict.swapping" : "conflict.swap")}</span>
            </Button>
          </DialogFooter>
        </>
      )}
    </Dialog>
  );
}
