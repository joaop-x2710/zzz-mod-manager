import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { convertFileSrc } from "@tauri-apps/api/core";
import { t } from "../i18n";
import type { Category, KeybindField, LibraryModDto, ModKeybind, XxmiInstallProgress, ZzmiStatus } from "../types/ipc";
import { getModKeybinds, KNOWN_ZZZ_CHARACTERS, setModKeybind } from "../api/tauri";
import { findZzzCharacterArt } from "../data/zzzCharacters";
import { cn } from "../lib/utils";
import { Thumb } from "./Thumb";
import { XxmiProgress } from "./XxmiProgress";
import { Badge } from "./ui/badge";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import { Select } from "./ui/select";
import {
  CharacterAvatar,
  LibraryDashboard,
  matchCategory,
  UNSORTED_CHAR,
} from "./LibraryDashboard";

interface LibraryViewProps {
  mods: LibraryModDto[];
  loading: boolean;
  modsDirExists: boolean;
  selectedModId: string | null;
  selectedCharacter: string;
  onSelectCharacter: (charName: string) => void;
  onSelectMod: (id: string) => void;
  onToggleMod: (mod: LibraryModDto) => void;
  onAssignCharacter: (modId: string, character: string, characterId: number | null) => void;
  onUpdateMod: (modId: string) => void;
  onOpenModFolder: (modId: string) => void;
  onDeleteMod: (mod: LibraryModDto) => void;
  onReinstallMod: (mod: LibraryModDto) => void;
  onImportArchives: () => void;
  onImportFolders: () => void;
  onGoBrowse: () => void;
  zzmiStatus: ZzmiStatus;
  installingXxmi: boolean;
  installProgress: XxmiInstallProgress | null;
  detectingZzmi: boolean;
  onBrowseZzmiFolder: () => void;
  onInstallXxmi: () => void;
  onDetectZzmi: () => void;
  onOpenXxmiReleases: () => void;
  busyToggleIds: Set<string>;
  busyUpdateIds: Set<string>;
  knownCharacterCategories: Map<string, number>;
  categories: Category[];
  overlapCount: number;
  checkingUpdates: boolean;
  onOpenOverlaps: () => void;
  onCheckUpdates: () => void;
}

type QuickFilter = "all" | "active" | "updates" | null;

const ALL_FILTER = "__ALL__";
const MAX_PHOTOS = 8;

const BARE_MODIFIER_CODES = new Set([
  "ControlLeft",
  "ControlRight",
  "AltLeft",
  "AltRight",
  "ShiftLeft",
  "ShiftRight",
  "MetaLeft",
  "MetaRight",
]);

const SPECIAL_KEY_MAP: Record<string, string> = {
  ArrowUp: "VK_UP",
  ArrowDown: "VK_DOWN",
  ArrowLeft: "VK_LEFT",
  ArrowRight: "VK_RIGHT",
  Space: "VK_SPACE",
  Enter: "VK_RETURN",
  NumpadEnter: "VK_RETURN",
  Tab: "VK_TAB",
  Backspace: "VK_BACK",
  Insert: "VK_INSERT",
  Delete: "VK_DELETE",
  Home: "VK_HOME",
  End: "VK_END",
  PageUp: "VK_PRIOR",
  PageDown: "VK_NEXT",
  NumpadAdd: "VK_ADD",
  NumpadSubtract: "VK_SUBTRACT",
  NumpadMultiply: "VK_MULTIPLY",
  NumpadDivide: "VK_DIVIDE",
  NumpadDecimal: "VK_DECIMAL",
  Minus: "VK_OEM_MINUS",
  Equal: "VK_OEM_PLUS",
  BracketLeft: "VK_OEM_4",
  BracketRight: "VK_OEM_6",
  Backslash: "VK_OEM_5",
  Semicolon: "VK_OEM_1",
  Quote: "VK_OEM_7",
  Comma: "VK_OEM_COMMA",
  Period: "VK_OEM_PERIOD",
  Slash: "VK_OEM_2",
  Backquote: "VK_OEM_3",
  CapsLock: "VK_CAPITAL",
  ScrollLock: "VK_SCROLL",
  NumLock: "VK_NUMLOCK",
  Pause: "VK_PAUSE",
  PrintScreen: "VK_SNAPSHOT",
};

function codeTo3dmigotoKey(code: string): string | null {
  if (/^Key[A-Z]$/.test(code)) return code.slice(3);
  if (/^Digit[0-9]$/.test(code)) return code.slice(5);
  if (/^F([1-9]|1[0-2])$/.test(code)) return code;
  if (/^Numpad[0-9]$/.test(code)) return `VK_NUMPAD${code.slice(6)}`;
  return SPECIAL_KEY_MAP[code] ?? null;
}

const NEGATIVE_MODIFIERS = new Set([
  "no_alt",
  "no_ctrl",
  "no_shift",
  "no_modifiers",
  "no_tab",
]);

const DISPLAY_TOKEN_MAP: Record<string, string> = {
  ctrl: "Ctrl",
  alt: "Alt",
  shift: "Shift",
  tab: "Tab",
  win: "Win",
  lwin: "Win",
  rwin: "Win",
  vk_up: "Up",
  vk_down: "Down",
  vk_left: "Left",
  vk_right: "Right",
  vk_space: "Space",
  vk_return: "Enter",
  vk_tab: "Tab",
  vk_back: "Backspace",
  vk_insert: "Insert",
  vk_delete: "Delete",
  vk_home: "Home",
  vk_end: "End",
  vk_prior: "Page Up",
  vk_next: "Page Down",
  vk_add: "Num +",
  vk_subtract: "Num -",
  vk_multiply: "Num *",
  vk_divide: "Num /",
  vk_decimal: "Num .",
  vk_oem_minus: "-",
  vk_oem_plus: "=",
  vk_oem_4: "[",
  vk_oem_6: "]",
  vk_oem_5: "\\",
  vk_oem_1: ";",
  vk_oem_7: "'",
  vk_oem_comma: ",",
  vk_oem_period: ".",
  vk_oem_2: "/",
  vk_oem_3: "`",
  vk_capital: "Caps Lock",
  vk_scroll: "Scroll Lock",
  vk_numlock: "Num Lock",
  vk_pause: "Pause",
  vk_snapshot: "Print Screen",
};

function formatKeyForDisplay(raw: string): string {
  const tokens = raw.trim().split(/\s+/).filter(Boolean);
  const visible = tokens.filter((tok) => !NEGATIVE_MODIFIERS.has(tok.toLowerCase()));
  if (visible.length === 0) return raw;

  return visible
    .map((tok) => {
      const lower = tok.toLowerCase();
      if (DISPLAY_TOKEN_MAP[lower]) return DISPLAY_TOKEN_MAP[lower];
      if (/^vk_numpad[0-9]$/.test(lower)) return `Num ${lower.slice(9)}`;
      if (/^f([1-9]|1[0-2])$/.test(lower)) return tok.toUpperCase();
      if (tok.length === 1) return tok.toUpperCase();
      if (lower.startsWith("vk_")) {
        const rest = tok.slice(3);
        return rest.charAt(0).toUpperCase() + rest.slice(1).toLowerCase();
      }
      return tok;
    })
    .join(" + ");
}

function format3dmigotoKey(baseKey: string, e: KeyboardEvent, originalValue: string): string {
  const pressed = new Set<string>();
  if (e.ctrlKey) pressed.add("ctrl");
  if (e.altKey) pressed.add("alt");
  if (e.shiftKey) pressed.add("shift");

  const ordered: string[] = [];
  for (const tok of originalValue.split(/\s+/)) {
    const lower = tok.toLowerCase();
    if (pressed.has(lower) && !ordered.includes(lower)) {
      ordered.push(lower);
    }
  }
  for (const mod of ["ctrl", "alt", "shift"]) {
    if (pressed.has(mod) && !ordered.includes(mod)) {
      ordered.push(mod);
    }
  }
  ordered.push(baseKey);
  return ordered.join(" ");
}

// keybind-btn has no CSS: it is the hook the capture pointerdown check looks for
const keyBtnClass =
  "keybind-btn inline-flex h-(--control-sm) min-w-(--control-sm) items-center justify-center whitespace-nowrap rounded-sm border border-b-2 border-(color:--border-strong) bg-popover px-2.5 font-mono text-[0.8125rem] leading-none font-medium tracking-[0] text-foreground [transition:border-color_var(--dur)_var(--ease),color_var(--dur)_var(--ease),background-color_var(--dur)_var(--ease),translate_var(--dur-fast)_ease-out] enabled:hover:border-[oklch(1_0_0/0.28)] enabled:hover:bg-muted enabled:active:translate-y-px enabled:active:border-b";
const keyBtnCapturing =
  "border-primary bg-[oklch(0.951_0.21_116.3/0.08)] font-sans text-primary animate-[keybind-capture_1.2s_ease-in-out_infinite]";
const keyResetClass =
  "grid size-(--control-sm) place-items-center rounded-sm text-(color:--subtle-foreground) [transition:color_var(--dur)_var(--ease),background-color_var(--dur)_var(--ease),scale_var(--dur-fast)_ease-out] enabled:hover:bg-accent enabled:hover:text-foreground enabled:active:scale-95";
const keySlotClass = "inline-flex items-center gap-1.5";

interface CaptureTarget {
  file: string;
  section: string;
  field: KeybindField;
  current: string;
}

function ResetIcon() {
  return (
    <svg className="icon" viewBox="0 0 20 20" aria-hidden="true">
      <path
        d="M4.5 8.5A6 6 0 1 1 6 14.2M4.5 4v4.5H9"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="square"
      />
    </svg>
  );
}

function SwapKeys({ mod }: { mod: LibraryModDto }) {
  const [keybinds, setKeybinds] = useState<ModKeybind[]>([]);
  const [capturing, setCapturing] = useState<CaptureTarget | null>(null);
  const [saving, setSaving] = useState(false);
  const [edited, setEdited] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const list = await getModKeybinds(mod.id);
      return list;
    } catch {
      return [];
    }
  }, [mod.id]);

  const saveKey = useCallback(
    (file: string, section: string, field: KeybindField, value: string) => {
      setCapturing(null);
      setError(null);
      setSaving(true);
      setModKeybind(mod.id, file, section, field, value)
        .then(() => {
          setEdited(true);
          return load();
        })
        .then((list) => setKeybinds(list))
        .catch((err) => setError(String(err)))
        .finally(() => setSaving(false));
    },
    [load, mod.id],
  );

  useEffect(() => {
    let cancelled = false;
    load().then((list) => {
      if (!cancelled) setKeybinds(list);
    });
    return () => {
      cancelled = true;
    };
  }, [load, mod.enabled]);

  useEffect(() => {
    if (!capturing) return;

    const onKeyDown = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();

      if (e.code === "Escape" || e.key === "Escape") {
        setCapturing(null);
        return;
      }
      if (BARE_MODIFIER_CODES.has(e.code)) {
        return;
      }

      const mapped = codeTo3dmigotoKey(e.code);
      if (!mapped) {
        setError(t("library.keybindUnmapped", { key: e.code || e.key }));
        setCapturing(null);
        return;
      }

      const nextValue = format3dmigotoKey(mapped, e, capturing.current);
      saveKey(capturing.file, capturing.section, capturing.field, nextValue);
    };

    const onCancel = () => setCapturing(null);
    const onPointerDown = (e: PointerEvent) => {
      const el = e.target as HTMLElement | null;
      if (!el?.closest(".keybind-btn")) {
        setCapturing(null);
      }
    };

    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("blur", onCancel);
    window.addEventListener("pointerdown", onPointerDown, true);
    return () => {
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("blur", onCancel);
      window.removeEventListener("pointerdown", onPointerDown, true);
    };
  }, [capturing, saveKey]);

  if (keybinds.length === 0) return null;

  const isTarget = (kb: ModKeybind, field: KeybindField) =>
    capturing?.file === kb.file && capturing.section === kb.section && capturing.field === field;

  const startCapture = (kb: ModKeybind, field: KeybindField, current: string) => {
    if (mod.meta_corrupt || saving) return;
    setError(null);
    setCapturing((prev) =>
      prev?.file === kb.file && prev.section === kb.section && prev.field === field
        ? null
        : { file: kb.file, section: kb.section, field, current },
    );
  };

  return (
    <div className="grid gap-(--space-2) border-t border-border pt-(--space-4)">
      <h4 className="tactical-heading text-(length:--text-sm) font-semibold text-muted-foreground">{t("library.swapKeys")}</h4>
      <ul className="grid">
        {keybinds.map((kb) => {
          const detailTip = [
            `[${kb.section}]`,
            kb.file,
            ...kb.vars.map((v) => `${v.name} = ${v.values.join(",")}`),
          ].join("\n");

          return (
            <li
              key={`${kb.file}::${kb.section}`}
              className="grid gap-1 border-t border-border py-1.5 first:border-t-0 first:pt-0"
            >
              <div className="flex min-w-0 items-center justify-between gap-(--space-3)">
                <span className="min-w-0 cursor-help truncate text-(length:--text-sm) text-foreground" title={detailTip}>
                  {kb.label}
                </span>
                <span className="flex shrink-0 flex-wrap items-center justify-end gap-(--space-2)">
                  {kb.key !== null && (
                    <span className={keySlotClass}>
                      <button
                        type="button"
                        className={cn(keyBtnClass, isTarget(kb, "key") && keyBtnCapturing)}
                        disabled={mod.meta_corrupt || saving}
                        aria-disabled={mod.meta_corrupt || saving ? "true" : undefined}
                        title={kb.key}
                        aria-label={t("library.keybindEditLabel", {
                          label: kb.label,
                          key: formatKeyForDisplay(kb.key),
                        })}
                        onClick={() => {
                          if (kb.key !== null) startCapture(kb, "key", kb.key);
                        }}
                      >
                        {isTarget(kb, "key") ? t("library.pressKey") : formatKeyForDisplay(kb.key)}
                      </button>
                      {kb.original_key !== null && (
                        <button
                          type="button"
                          className={keyResetClass}
                          disabled={mod.meta_corrupt || saving}
                          aria-disabled={mod.meta_corrupt || saving ? "true" : undefined}
                          title={t("library.keybindReset", {
                            label: kb.label,
                            key: formatKeyForDisplay(kb.original_key),
                          })}
                          aria-label={t("library.keybindReset", {
                            label: kb.label,
                            key: formatKeyForDisplay(kb.original_key),
                          })}
                          onClick={() => {
                            if (kb.original_key !== null) {
                              saveKey(kb.file, kb.section, "key", kb.original_key);
                            }
                          }}
                        >
                          <ResetIcon />
                        </button>
                      )}
                    </span>
                  )}
                  {kb.back !== null && (
                    <span className={keySlotClass}>
                      <span className="text-[0.6875rem] text-(color:--subtle-foreground)">{t("library.keyBack")}</span>
                      <span className={keySlotClass}>
                        <button
                          type="button"
                          className={cn(keyBtnClass, isTarget(kb, "back") && keyBtnCapturing)}
                          disabled={mod.meta_corrupt || saving}
                          aria-disabled={mod.meta_corrupt || saving ? "true" : undefined}
                          title={kb.back}
                          aria-label={t("library.keybindEditLabel", {
                            label: `${kb.label} ${t("library.keyBack")}`,
                            key: formatKeyForDisplay(kb.back),
                          })}
                          onClick={() => {
                            if (kb.back !== null) startCapture(kb, "back", kb.back);
                          }}
                        >
                          {isTarget(kb, "back") ? t("library.pressKey") : formatKeyForDisplay(kb.back)}
                        </button>
                        {kb.original_back !== null && (
                          <button
                            type="button"
                            className={keyResetClass}
                            disabled={mod.meta_corrupt || saving}
                            aria-disabled={mod.meta_corrupt || saving ? "true" : undefined}
                            title={t("library.keybindReset", {
                              label: `${kb.label} ${t("library.keyBack")}`,
                              key: formatKeyForDisplay(kb.original_back),
                            })}
                            aria-label={t("library.keybindReset", {
                              label: `${kb.label} ${t("library.keyBack")}`,
                              key: formatKeyForDisplay(kb.original_back),
                            })}
                            onClick={() => {
                              if (kb.original_back !== null) {
                                saveKey(kb.file, kb.section, "back", kb.original_back);
                              }
                            }}
                          >
                            <ResetIcon />
                          </button>
                        )}
                      </span>
                    </span>
                  )}
                </span>
              </div>
            </li>
          );
        })}
      </ul>
      {error && <div className="inline-warn">{error}</div>}
      {edited && <p className="text-(length:--text-xs) text-muted-foreground">{t("library.keybindF10Hint")}</p>}
    </div>
  );
}

// preview_paths arrives with the backend batch; until then preview_path is the only photo.
function modPhotos(mod: LibraryModDto): string[] {
  const paths = "preview_paths" in mod ? mod.preview_paths : undefined;
  const list =
    Array.isArray(paths) && paths.length > 0
      ? paths.filter((p): p is string => typeof p === "string")
      : mod.preview_path
        ? [mod.preview_path]
        : [];
  return list.slice(0, MAX_PHOTOS);
}

function UpdateIcon() {
  const label = t("library.badgeUpdate");
  return (
    <svg className="icon text-info" viewBox="0 0 20 20" role="img" aria-label={label}>
      <title>{label}</title>
      <path d="M10 2.5 16.5 9H12v8.5H8V9H3.5Z" fill="currentColor" />
    </svg>
  );
}

function ConflictIcon() {
  const label = t("library.badgeConflict");
  return (
    <svg className="icon text-warning" viewBox="0 0 20 20" role="img" aria-label={label}>
      <title>{label}</title>
      <path d="M10 2.5 18.5 17.5h-17Z" fill="none" stroke="currentColor" strokeWidth="2" />
      <path d="M10 8v4.5m0 1.5v1.5" stroke="currentColor" strokeWidth="2" />
    </svg>
  );
}

const chipClass = "bg-[oklch(0.142_0.004_115/0.78)] backdrop-blur-[8px]";
const navArrowClass =
  "absolute top-1/2 z-2 min-h-9 w-9 -translate-y-1/2 rounded-full border-(color:--border-strong) bg-[oklch(0.145_0.004_115/0.72)] p-0 backdrop-blur-[8px] aria-disabled:opacity-25";

const colClass = "flex min-h-0 min-w-0 flex-col border-e border-border bg-background last:border-e-0";
const colHeaderClass =
  "flex min-h-(--colhead-h) items-center gap-(--space-3) border-b border-border bg-background px-(--space-4)";
const colTitleClass = "truncate font-sans text-(length:--text-sm) font-semibold tracking-[0] text-foreground";
const emptyClass = "flex flex-1 flex-col items-center justify-center gap-(--space-3) p-(--space-6) text-center";
const dtClass = "text-(color:--subtle-foreground)";
const ddClass = "min-w-0 wrap-anywhere text-foreground";

// Drop target wins over selected, selected wins over hover, as in the old CSS
function charRowClass(selected: boolean, dropTarget: boolean, idleColor = "text-muted-foreground") {
  return cn(
    "flex min-h-(--row-sm) w-full items-center justify-between gap-2.5 rounded-md px-2 text-start text-(length:--text-md) [transition:background-color_var(--dur)_var(--ease),color_var(--dur)_var(--ease)]",
    dropTarget
      ? "bg-[oklch(0.951_0.21_116.3/0.1)] text-foreground outline-2 -outline-offset-2 outline-primary outline-dashed"
      : selected
        ? "bg-(--accent-strong) text-foreground"
        : cn(idleColor, "hover:bg-accent hover:text-foreground"),
    selected && "font-medium",
  );
}

// Native scroll-snap carousel; JS only drives the arrows, keys, counter and thumbs.
function Gallery({ mod }: { mod: LibraryModDto }) {
  const photos = modPhotos(mod);
  const trackRef = useRef<HTMLDivElement>(null);
  const [index, setIndex] = useState(0);
  const title = mod.meta?.title || mod.display_name;
  const total = photos.length;
  const many = total > 1;

  const go = (i: number) => {
    const track = trackRef.current;
    if (!track) return;
    track.scrollTo({ left: Math.max(0, Math.min(i, total - 1)) * track.clientWidth });
  };

  return (
    <div className="grid gap-(--space-2)">
      <div className="relative overflow-hidden rounded-(--radius) border border-border bg-card">
        {(mod.has_update || (mod.enabled && mod.conflicts.length > 0)) && (
          <div className="absolute start-(--space-2) top-(--space-2) z-2 flex gap-1.5">
            {mod.has_update && <Badge variant="update" className={chipClass}>{t("library.badgeUpdate")}</Badge>}
            {mod.enabled && mod.conflicts.length > 0 && (
              <Badge variant="warn" className={chipClass}>{t("library.badgeConflict")}</Badge>
            )}
          </div>
        )}
        <div
          ref={trackRef}
          className="flex snap-x snap-mandatory overflow-x-auto overscroll-x-contain [scrollbar-width:none] focus-visible:-outline-offset-2 motion-safe:scroll-smooth"
          role="region"
          aria-label={t("library.photosLabel", { name: title })}
          tabIndex={many ? 0 : undefined}
          onScroll={(e) => {
            const el = e.currentTarget;
            if (el.clientWidth > 0) setIndex(Math.round(el.scrollLeft / el.clientWidth));
          }}
          onKeyDown={(e) => {
            const step = e.key === "ArrowLeft" ? -1 : e.key === "ArrowRight" ? 1 : 0;
            if (!step || !many) return;
            e.preventDefault();
            go(index + step);
          }}
        >
          {total === 0 ? (
            <div className="slide">
              <Thumb src={null} alt="" fit="contain" />
            </div>
          ) : (
            photos.map((path, i) => (
              <div className="slide" key={i}>
                <Thumb
                  src={convertFileSrc(path)}
                  alt={many ? t("library.photoLabel", { current: i + 1, total }) : title}
                  fit="contain"
                  eager={i === 0}
                />
              </div>
            ))
          )}
        </div>
        {many && (
          <>
            <Button
              variant="outline"
              className={cn(navArrowClass, "start-(--space-2)")}
              aria-label={t("library.prevPhoto")}
              aria-disabled={index <= 0 ? "true" : undefined}
              onClick={() => go(index - 1)}
            >
              <svg className="icon" viewBox="0 0 20 20" aria-hidden="true">
                <path d="m12.5 4-6 6 6 6" fill="none" stroke="currentColor" strokeWidth="2" />
              </svg>
            </Button>
            <Button
              variant="outline"
              className={cn(navArrowClass, "end-(--space-2)")}
              aria-label={t("library.nextPhoto")}
              aria-disabled={index >= total - 1 ? "true" : undefined}
              onClick={() => go(index + 1)}
            >
              <svg className="icon" viewBox="0 0 20 20" aria-hidden="true">
                <path d="m7.5 4 6 6-6 6" fill="none" stroke="currentColor" strokeWidth="2" />
              </svg>
            </Button>
            <span
              className="absolute end-(--space-2) bottom-(--space-2) z-2 rounded-sm bg-[oklch(0.145_0.004_115/0.78)] px-[0.4375rem] py-0.5 font-mono text-[0.6875rem] text-muted-foreground tabular-nums backdrop-blur-[8px]"
              aria-live="polite"
            >
              {t("library.photoCounter", { current: index + 1, total })}
            </span>
          </>
        )}
      </div>
      {many && (
        <div className="flex gap-1.5 overflow-x-auto p-[2px] [scrollbar-width:none]">
          {photos.map((path, i) => (
            <button
              key={i}
              type="button"
              className={cn(
                // thumb-btn stays as the hook for ".thumb-btn .thumb" in library.css
                "thumb-btn relative h-[2.375rem] w-15 flex-none overflow-hidden rounded-sm border [transition:opacity_var(--dur)_var(--ease),border-color_var(--dur)_var(--ease),scale_var(--dur-fast)_ease-out] active:scale-97",
                i === index ? "border-primary opacity-100" : "border-border opacity-60 hover:opacity-90",
              )}
              aria-label={t("library.photoLabel", { current: i + 1, total })}
              aria-current={i === index ? "true" : undefined}
              onClick={() => go(i)}
            >
              <Thumb src={convertFileSrc(path)} alt="" />
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export function LibraryView({
  mods,
  loading,
  modsDirExists,
  selectedModId,
  selectedCharacter,
  onSelectCharacter,
  onSelectMod,
  onToggleMod,
  onAssignCharacter,
  onUpdateMod,
  onOpenModFolder,
  onDeleteMod,
  onReinstallMod,
  onImportArchives,
  onImportFolders,
  onGoBrowse,
  zzmiStatus,
  installingXxmi,
  installProgress,
  detectingZzmi,
  onBrowseZzmiFolder,
  onInstallXxmi,
  onDetectZzmi,
  onOpenXxmiReleases,
  busyToggleIds,
  busyUpdateIds,
  knownCharacterCategories,
  categories,
  overlapCount,
  checkingUpdates,
  onOpenOverlaps,
  onCheckUpdates,
}: LibraryViewProps) {
  const [searchQuery, setSearchQuery] = useState("");
  const [quickFilter, setQuickFilter] = useState<QuickFilter>(null);
  const [draggingModId, setDraggingModId] = useState<string | null>(null);
  const [dropTargetChar, setDropTargetChar] = useState<string | null>(null);

  const normalizedQuery = searchQuery.trim().toLowerCase();
  const xxmiOnly = zzmiStatus === "xxmi_without_zzmi";
  const showDashboard =
    selectedCharacter === ALL_FILTER && !normalizedQuery && quickFilter === null;
  const showBackToOverview =
    selectedCharacter === ALL_FILTER && (Boolean(normalizedQuery) || quickFilter !== null);

  const characterIconMap = useMemo(() => {
    const grouped = new Map<string, LibraryModDto[]>();
    for (const mod of mods) {
      const charName = mod.character || UNSORTED_CHAR;
      if (charName.toLowerCase() === UNSORTED_CHAR.toLowerCase()) continue;
      const list = grouped.get(charName);
      if (list) list.push(mod);
      else grouped.set(charName, [mod]);
    }
    const map = new Map<string, string[]>();
    for (const [charName, charMods] of grouped.entries()) {
      const cat = matchCategory(charName, charMods, categories);
      const art = findZzzCharacterArt(charName);
      const raw =
        charName.toLowerCase() === "sunbringer"
          ? [art?.circleIcon, cat?.icon_url, art?.image]
          : [cat?.icon_url, art?.circleIcon, art?.image];
      const sources = Array.from(new Set(raw.filter((u): u is string => Boolean(u))));
      map.set(charName, sources);
    }
    return map;
  }, [mods, categories]);

  // Build character counts across mods that match the search filter (or all mods for character name matching).
  const { characterCounts, unsortedCount, totalCount } = useMemo(() => {
    const counts = new Map<string, number>();
    let unsorted = 0;

    for (const mod of mods) {
      const charName = mod.character || UNSORTED_CHAR;
      const matchesModOrChar =
        !normalizedQuery ||
        mod.display_name.toLowerCase().includes(normalizedQuery) ||
        mod.id.toLowerCase().includes(normalizedQuery) ||
        (mod.group?.toLowerCase().includes(normalizedQuery) ?? false) ||
        charName.toLowerCase().includes(normalizedQuery) ||
        (mod.meta?.author?.toLowerCase().includes(normalizedQuery) ?? false) ||
        (mod.meta?.file_name?.toLowerCase().includes(normalizedQuery) ?? false);

      if (!matchesModOrChar) continue;

      if (charName.toLowerCase() === UNSORTED_CHAR.toLowerCase()) {
        unsorted += 1;
      } else {
        counts.set(charName, (counts.get(charName) ?? 0) + 1);
      }
    }

    const sortedChars = Array.from(counts.entries()).sort((a, b) =>
      a[0].localeCompare(b[0]),
    );

    const total = sortedChars.reduce((acc, [, c]) => acc + c, 0) + unsorted;
    return { characterCounts: sortedChars, unsortedCount: unsorted, totalCount: total };
  }, [mods, normalizedQuery]);

  const filteredMods = useMemo(() => {
    return mods.filter((mod) => {
      const charName = mod.character || UNSORTED_CHAR;
      if (selectedCharacter !== ALL_FILTER) {
        if (selectedCharacter === UNSORTED_CHAR) {
          if (charName.toLowerCase() !== UNSORTED_CHAR.toLowerCase()) return false;
        } else if (charName !== selectedCharacter) {
          return false;
        }
      } else if (quickFilter === "active") {
        if (!mod.enabled) return false;
      } else if (quickFilter === "updates") {
        if (!mod.has_update) return false;
      }

      if (!normalizedQuery) return true;
      return (
        mod.display_name.toLowerCase().includes(normalizedQuery) ||
        mod.id.toLowerCase().includes(normalizedQuery) ||
        (mod.group?.toLowerCase().includes(normalizedQuery) ?? false) ||
        charName.toLowerCase().includes(normalizedQuery) ||
        (mod.meta?.author?.toLowerCase().includes(normalizedQuery) ?? false) ||
        (mod.meta?.file_name?.toLowerCase().includes(normalizedQuery) ?? false)
      );
    });
  }, [mods, selectedCharacter, quickFilter, normalizedQuery]);

  const selectCharacterAndMod = useCallback(
    (charName: string) => {
      onSelectCharacter(charName);
      setQuickFilter(null);
      if (charName === ALL_FILTER) return;
      const matches = mods.filter((mod) => {
        const c = mod.character || UNSORTED_CHAR;
        return charName === UNSORTED_CHAR
          ? c.toLowerCase() === UNSORTED_CHAR.toLowerCase()
          : c === charName;
      });
      if (matches.length > 0 && !matches.some((m) => m.id === selectedModId)) {
        onSelectMod(matches[0].id);
      }
    },
    [mods, selectedModId, onSelectMod, onSelectCharacter],
  );

  const applyQuickFilter = useCallback(
    (filter: Exclude<QuickFilter, null>) => {
      onSelectCharacter(ALL_FILTER);
      setQuickFilter(filter);
      const matches = mods.filter((mod) =>
        filter === "active" ? mod.enabled : filter === "updates" ? mod.has_update : true,
      );
      if (matches.length > 0 && !matches.some((m) => m.id === selectedModId)) {
        onSelectMod(matches[0].id);
      }
    },
    [mods, selectedModId, onSelectMod, onSelectCharacter],
  );

  const handleBackToOverview = useCallback(() => {
    setQuickFilter(null);
    setSearchQuery("");
    onSelectCharacter(ALL_FILTER);
  }, [onSelectCharacter]);

  const selectedMod = useMemo(
    () => mods.find((m) => m.id === selectedModId) ?? null,
    [mods, selectedModId],
  );

  // All selectable characters for the detail inspector dropdown.
  const allAssignableCharacters = useMemo(() => {
    const set = new Set<string>(KNOWN_ZZZ_CHARACTERS);
    for (const mod of mods) {
      if (mod.character && mod.character.toLowerCase() !== UNSORTED_CHAR.toLowerCase()) {
        set.add(mod.character);
      }
    }
    for (const key of knownCharacterCategories.keys()) {
      set.add(key);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [mods, knownCharacterCategories]);

  const handleDragStart = (e: React.DragEvent, modId: string) => {
    setDraggingModId(modId);
    e.dataTransfer.setData("text/plain", modId);
    e.dataTransfer.effectAllowed = "move";
  };

  const handleDragEnd = () => {
    setDraggingModId(null);
    setDropTargetChar(null);
  };

  const handleDropOnCharacter = (e: React.DragEvent, targetChar: string) => {
    e.preventDefault();
    const modId = e.dataTransfer.getData("text/plain") || draggingModId;
    setDropTargetChar(null);
    setDraggingModId(null);
    if (!modId) return;
    const catId = knownCharacterCategories.get(targetChar) ?? null;
    onAssignCharacter(modId, targetChar, catId);
  };

  const selectedHeaderLabel = showDashboard
    ? t("library.overviewHeader")
    : selectedCharacter === ALL_FILTER
      ? quickFilter === "active"
        ? t("library.filterActive")
        : quickFilter === "updates"
          ? t("library.filterUpdates")
          : quickFilter === "all"
            ? t("library.filterAll")
            : t("library.allCharacters")
      : selectedCharacter === UNSORTED_CHAR
        ? t("library.unsortedLabel")
        : selectedCharacter;

  const filterBarLabel =
    quickFilter === "active"
      ? t("library.filterActive")
      : quickFilter === "updates"
        ? t("library.filterUpdates")
        : quickFilter === "all"
          ? t("library.filterAll")
          : t("library.filterSearch", { term: searchQuery.trim() });

  return (
    <div
      className={cn(
        "grid h-full min-h-0 flex-1",
        showDashboard
          ? "grid-cols-[clamp(14rem,16vw,20rem)_minmax(0,1fr)]"
          : "grid-cols-[clamp(13rem,15vw,18rem)_minmax(0,1fr)_clamp(22rem,29vw,33rem)]",
      )}
    >
      {/* Column 1: Characters */}
      <aside className={colClass} aria-label={t("library.charactersHeader")}>
        <div className={colHeaderClass}>
          <h2 className={colTitleClass}>{t("library.charactersHeader")}</h2>
        </div>

        <div className="border-b border-border p-(--space-3)">
          <Input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder={t("library.searchPlaceholder")}
            aria-label={t("library.searchPlaceholder")}
          />
        </div>

        <div
          className="min-h-0 flex-1 overflow-y-auto p-(--space-2)"
          role="listbox"
          aria-label={t("library.charactersHeader")}
        >
          <button
            type="button"
            role="option"
            aria-selected={selectedCharacter === ALL_FILTER}
            className={charRowClass(selectedCharacter === ALL_FILTER, false)}
            onClick={() => selectCharacterAndMod(ALL_FILTER)}
          >
            <span className="char-name">{t("library.allCharacters")}</span>
            <span className="char-count tabular">{totalCount}</span>
          </button>

          {characterCounts.map(([charName, count]) => {
            const isDropTarget = dropTargetChar === charName;
            return (
              <button
                key={charName}
                type="button"
                role="option"
                aria-selected={selectedCharacter === charName}
                className={charRowClass(selectedCharacter === charName, isDropTarget)}
                onClick={() => selectCharacterAndMod(charName)}
                onDragOver={(e) => {
                  e.preventDefault();
                  e.dataTransfer.dropEffect = "move";
                  if (dropTargetChar !== charName) setDropTargetChar(charName);
                }}
                onDragLeave={() => {
                  if (dropTargetChar === charName) setDropTargetChar(null);
                }}
                onDrop={(e) => handleDropOnCharacter(e, charName)}
                title={draggingModId ? t("library.dropAssignHint", { character: charName }) : charName}
              >
                <CharacterAvatar name={charName} sources={characterIconMap.get(charName) ?? []} />
                <span className="char-name">{charName}</span>
                <span className="char-count tabular">{count}</span>
              </button>
            );
          })}

          <button
            type="button"
            role="option"
            aria-selected={selectedCharacter === UNSORTED_CHAR}
            className={charRowClass(
              selectedCharacter === UNSORTED_CHAR,
              dropTargetChar === UNSORTED_CHAR,
              "text-(color:--subtle-foreground)",
            )}
            onClick={() => selectCharacterAndMod(UNSORTED_CHAR)}
            onDragOver={(e) => {
              e.preventDefault();
              e.dataTransfer.dropEffect = "move";
              if (dropTargetChar !== UNSORTED_CHAR) setDropTargetChar(UNSORTED_CHAR);
            }}
            onDragLeave={() => {
              if (dropTargetChar === UNSORTED_CHAR) setDropTargetChar(null);
            }}
            onDrop={(e) => handleDropOnCharacter(e, UNSORTED_CHAR)}
          >
            <span className="char-name">{t("library.unsortedLabel")}</span>
            <span className="char-count tabular">{unsortedCount}</span>
          </button>
        </div>
      </aside>

      {/* Column 2: Dashboard or Mods list */}
      <section className={colClass} aria-label={t("library.modsHeader")}>
        <div className={cn(colHeaderClass, "justify-between")}>
          <div className="flex min-w-0 items-center gap-(--space-2)">
            <h2 className={colTitleClass}>{selectedHeaderLabel}</h2>
            <span className="count-pill tabular">
              {showDashboard ? mods.length : filteredMods.length}
            </span>
          </div>
          <div className="flex items-center gap-(--space-2)">
            <button
              type="button"
              className="mini-btn"
              onClick={onImportArchives}
              disabled={!modsDirExists}
              aria-disabled={!modsDirExists ? "true" : undefined}
              title={t("library.importArchiveTitle")}
            >
              {t("library.importArchiveBtn")}
            </button>
            <button
              type="button"
              className="mini-btn"
              onClick={onImportFolders}
              disabled={!modsDirExists}
              aria-disabled={!modsDirExists ? "true" : undefined}
              title={t("library.importFolderTitle")}
            >
              {t("library.importFolderBtn")}
            </button>
          </div>
        </div>

        {showBackToOverview && (
          <div className="flex items-center justify-between gap-(--space-3) border-b border-border bg-card px-(--space-4) py-(--space-2)">
            <span className="truncate text-(length:--text-sm) text-muted-foreground">{filterBarLabel}</span>
            <button type="button" className="mini-btn" onClick={handleBackToOverview}>
              {t("library.backToOverview")}
            </button>
          </div>
        )}

        {!modsDirExists ? (
          <div className={emptyClass}>
            <div className="grid w-full max-w-[30rem] gap-(--space-4) rounded-lg border border-border bg-card p-(--space-6) text-start shadow-(--edge)">
              <div className="grid justify-items-start gap-(--space-2)">
                <Badge variant="warn">
                  {xxmiOnly ? t("zzmi.statusNoZzmi") : t("zzmi.statusMissing")}
                </Badge>
                <h3 className="text-(length:--text-lg) font-semibold text-foreground">
                  {xxmiOnly ? t("zzmi.xxmiOnlyTitle") : t("zzmi.setupTitle")}
                </h3>
              </div>
              <p className="text-(length:--text-sm) text-muted-foreground">
                {xxmiOnly ? t("zzmi.xxmiOnlyBody") : t("zzmi.setupBody")}
              </p>
              {(installingXxmi ||
                installProgress?.stage === "downloading" ||
                installProgress?.stage === "launching") && <XxmiProgress progress={installProgress} />}
              <div className="flex flex-wrap items-center gap-(--space-2)">
                {xxmiOnly ? (
                  <>
                    <Button onClick={onBrowseZzmiFolder}>{t("zzmi.chooseFolder")}</Button>
                    <Button variant="secondary" onClick={onInstallXxmi} disabled={installingXxmi}>
                      {installingXxmi ? t("zzmi.installingBtn") : t("zzmi.installBtn")}
                    </Button>
                  </>
                ) : (
                  <>
                    <Button onClick={onInstallXxmi} disabled={installingXxmi}>
                      {installingXxmi ? t("zzmi.installingBtn") : t("zzmi.installBtn")}
                    </Button>
                    <Button variant="secondary" onClick={onBrowseZzmiFolder}>
                      {t("zzmi.chooseFolder")}
                    </Button>
                  </>
                )}
                <Button variant="outline" onClick={onDetectZzmi} disabled={detectingZzmi}>
                  {detectingZzmi ? t("zzmi.detecting") : t("zzmi.redetect")}
                </Button>
              </div>
              <button
                type="button"
                className="justify-self-start text-(length:--text-xs) text-muted-foreground underline-offset-[0.2em] hover:text-foreground hover:underline"
                onClick={onOpenXxmiReleases}
              >
                {t("zzmi.manualDownload")}
              </button>
            </div>
          </div>
        ) : loading && mods.length === 0 ? (
          <div className={emptyClass}>
            <p className="empty-copy">{t("browse.loading")}</p>
          </div>
        ) : mods.length === 0 ? (
          <div className={emptyClass}>
            <h3 className="tactical-heading">{t("library.emptyTitle")}</h3>
            <p className="empty-copy">{t("library.emptyBody")}</p>
            <div className="mt-(--space-1) flex gap-(--space-3)">
              <Button onClick={onGoBrowse}>{t("library.emptyBrowse")}</Button>
              <Button variant="outline" onClick={onImportArchives}>
                {t("action.import")}
              </Button>
            </div>
          </div>
        ) : showDashboard ? (
          <LibraryDashboard
            mods={mods}
            categories={categories}
            overlapCount={overlapCount}
            modsDirExists={modsDirExists}
            checkingUpdates={checkingUpdates}
            onSelectCharacter={selectCharacterAndMod}
            onFilterActive={() => applyQuickFilter("active")}
            onFilterAll={() => applyQuickFilter("all")}
            onFilterUpdates={() => applyQuickFilter("updates")}
            onCheckUpdates={onCheckUpdates}
            onOpenOverlaps={onOpenOverlaps}
          />
        ) : filteredMods.length === 0 ? (
          <div className={emptyClass}>
            <p className="empty-copy">
              {t("library.filteredEmpty", { term: searchQuery.trim() || selectedHeaderLabel })}
            </p>
            <Button variant="outline" onClick={handleBackToOverview}>
              {t("library.clearFilter")}
            </Button>
          </div>
        ) : (
          <div className="grid min-h-0 flex-1 content-start gap-[2px] overflow-y-auto p-(--space-2)" role="list">
            {filteredMods.map((mod) => {
              const isSelected = mod.id === selectedModId;
              const isToggling = busyToggleIds.has(mod.id);
              return (
                <div
                  key={mod.id}
                  role="listitem"
                  draggable
                  onDragStart={(e) => handleDragStart(e, mod.id)}
                  onDragEnd={handleDragEnd}
                  className={cn(
                    "relative grid min-h-(--row-md) grid-cols-[minmax(0,1fr)_auto_var(--row-md)] items-center gap-x-(--space-3) rounded-md border ps-3 [transition:background-color_var(--dur)_var(--ease),border-color_var(--dur)_var(--ease)] not-last:before:pointer-events-none not-last:before:absolute not-last:before:bottom-0 not-last:before:left-(--space-4) not-last:before:h-px not-last:before:w-[30%] not-last:before:bg-(--border-strong)",
                    // Selected wins over hover, as in the old CSS
                    isSelected
                      ? "border-(color:--border-strong) bg-card shadow-[inset_2px_0_0_var(--primary)] not-last:before:opacity-0"
                      : "border-transparent hover:bg-accent",
                    draggingModId === mod.id && "opacity-50",
                  )}
                >
                  <button
                    type="button"
                    className="flex min-w-0 items-center gap-(--space-3) self-stretch text-start after:absolute after:inset-0 after:rounded-[inherit] focus-visible:outline-none focus-visible:after:outline-2 focus-visible:after:-outline-offset-2 focus-visible:after:outline-ring"
                    aria-current={isSelected ? "true" : undefined}
                    onClick={() => onSelectMod(mod.id)}
                  >
                    <span className="grid min-w-0 leading-[1.3]">
                      <span
                        className={cn(
                          "min-w-0 truncate text-(length:--text-md) font-medium [transition:color_var(--dur)_var(--ease)]",
                          mod.enabled ? "text-foreground" : "text-muted-foreground",
                        )}
                      >
                        {mod.display_name}
                      </span>
                      {mod.meta?.file_name && (
                        <span
                          className="truncate font-mono text-(length:--text-xs) text-(color:--subtle-foreground)"
                          title={mod.meta.file_name}
                        >
                          {mod.meta.file_name}
                        </span>
                      )}
                    </span>
                    {mod.group && (
                      <span className="flex-none text-(length:--text-xs) text-(color:--subtle-foreground)">{mod.group}</span>
                    )}
                  </button>

                  {/* Above the click layer so tooltips show, so it selects the row itself */}
                  <span className="relative z-1 flex gap-(--space-2)" onClick={() => onSelectMod(mod.id)}>
                    {mod.has_update && <UpdateIcon />}
                    {mod.enabled && mod.conflicts.length > 0 && <ConflictIcon />}
                  </span>

                  {/* Above the row's click layer so the switch never selects the row */}
                  <label className="relative z-1 grid size-(--row-md) cursor-pointer place-items-center">
                    <input
                      type="checkbox"
                      role="switch"
                      className="switch"
                      checked={mod.enabled}
                      onChange={() => {
                        if (!isToggling) onToggleMod(mod);
                      }}
                      aria-disabled={isToggling ? "true" : undefined}
                      aria-label={t("library.toggleLabel", {
                        name: mod.meta?.file_name
                          ? `${mod.display_name} (${mod.meta.file_name})`
                          : mod.display_name,
                      })}
                    />
                  </label>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Column 3: Detail pane (hidden in dashboard overview) */}
      {!showDashboard && (
        <section className={colClass} aria-label={t("library.detailHeader")}>
        <div className={colHeaderClass}>
          <h2 className={colTitleClass}>{t("library.detailHeader")}</h2>
        </div>

        {!selectedMod ? (
          <div className={emptyClass}>
            <p className="empty-copy">{t("library.selectMod")}</p>
          </div>
        ) : (
          <div className="grid min-h-0 flex-1 content-start gap-(--space-5) overflow-y-auto p-(--space-4)">
            <Gallery key={`gallery:${selectedMod.id}`} mod={selectedMod} />

            <h3 className="text-(length:--text-xl) leading-[1.3] font-semibold wrap-anywhere text-foreground">
              {selectedMod.meta?.title || selectedMod.display_name}
            </h3>

            {selectedMod.meta_corrupt && (
              <div className="inline-warn">{t("library.corruptMetaNote")}</div>
            )}

            <div className="flex flex-wrap gap-(--space-2)">
              <Button
                variant={selectedMod.enabled ? "outline" : "default"}
                onClick={() => {
                  if (!busyToggleIds.has(selectedMod.id)) onToggleMod(selectedMod);
                }}
                aria-disabled={busyToggleIds.has(selectedMod.id) ? "true" : undefined}
              >
                {selectedMod.enabled ? t("library.disableMod") : t("library.enableMod")}
              </Button>

              {selectedMod.has_update && (
                <Button
                  onClick={() => onUpdateMod(selectedMod.id)}
                  disabled={busyUpdateIds.has(selectedMod.id)}
                  aria-disabled={busyUpdateIds.has(selectedMod.id) ? "true" : undefined}
                >
                  {busyUpdateIds.has(selectedMod.id)
                    ? t("library.updating")
                    : t("library.updateNow")}
                </Button>
              )}

              <Button variant="outline" onClick={() => onOpenModFolder(selectedMod.id)}>
                {t("library.openFolder")}
              </Button>

              {/* Title on a wrapper: Button drops pointer events when disabled, exactly when this tooltip matters */}
              <span className="flex" title={selectedMod.meta?.gb_id ? undefined : t("library.reinstallNoGb")}>
                <Button
                  variant="outline"
                  onClick={() => onReinstallMod(selectedMod)}
                  disabled={!selectedMod.meta?.gb_id || busyUpdateIds.has(selectedMod.id)}
                >
                  {busyUpdateIds.has(selectedMod.id) ? t("library.updating") : t("library.reinstall")}
                </Button>
              </span>

              <Button
                variant="danger"
                onClick={() => onDeleteMod(selectedMod)}
                disabled={busyToggleIds.has(selectedMod.id) || busyUpdateIds.has(selectedMod.id)}
              >
                {t("library.deleteMod")}
              </Button>
            </div>

            <dl className="grid grid-cols-[7.25rem_minmax(0,1fr)] items-center gap-x-(--space-4) gap-y-(--space-2) text-(length:--text-sm)">
              <dt className={dtClass}>{t("library.fieldCharacter")}</dt>
              <dd className={ddClass}>
                <Select
                  value={selectedMod.character || UNSORTED_CHAR}
                  disabled={selectedMod.meta_corrupt}
                  aria-disabled={selectedMod.meta_corrupt ? "true" : undefined}
                  onChange={(e) => {
                    const nextChar = e.target.value;
                    const catId = knownCharacterCategories.get(nextChar) ?? null;
                    onAssignCharacter(selectedMod.id, nextChar, catId);
                  }}
                  aria-label={t("library.fieldCharacter")}
                >
                  <option value={UNSORTED_CHAR}>{t("library.unsorted")}</option>
                  {allAssignableCharacters.map((charName) => (
                    <option key={charName} value={charName}>
                      {charName}
                    </option>
                  ))}
                </Select>
              </dd>

              <dt className={dtClass}>{t("library.fieldAuthor")}</dt>
              <dd className={ddClass}>{selectedMod.meta?.author || "-"}</dd>

              {selectedMod.meta?.file_name && (
                <>
                  <dt className={dtClass}>{t("library.fieldSourceFile")}</dt>
                  <dd className={cn(ddClass, "mono-cell")}>{selectedMod.meta.file_name}</dd>
                </>
              )}

              <dt className={dtClass}>{t("library.fieldVersion")}</dt>
              <dd className={cn(ddClass, "mono-cell")}>{selectedMod.meta?.version || "-"}</dd>

              <dt className={dtClass}>{t("library.fieldFolderId")}</dt>
              <dd className={cn(ddClass, "mono-cell")}>{selectedMod.id}</dd>
            </dl>

            <SwapKeys key={`keys:${selectedMod.id}`} mod={selectedMod} />

            {selectedMod.conflicts.length > 0 && (
              <div className="rounded-(--radius) border border-[oklch(0.78_0.15_65/0.3)] bg-[oklch(0.78_0.15_65/0.06)] p-(--space-3)">
                <h4 className="tactical-heading mb-(--space-2) text-(length:--text-sm) text-warning">
                  {t("library.conflictsTitle", { count: selectedMod.conflicts.length })}
                </h4>
                <ul className="flex flex-col gap-(--space-2)">
                  {selectedMod.conflicts.map((c) => (
                    <li key={c.mod_id} className="rounded-sm border border-border bg-background p-(--space-2)">
                      <div className="font-mono text-(length:--text-xs) font-medium text-foreground">{c.mod_id}</div>
                      <div className="mt-(--space-1) text-(length:--text-xs) break-all text-muted-foreground tabular-nums">
                        {t("library.conflictHashes", { count: c.hashes.length })}:{" "}
                        <span className="mono-cell">{c.hashes.join(", ")}</span>
                      </div>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}
        </section>
      )}
    </div>
  );
}
