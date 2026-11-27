import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { convertFileSrc } from "@tauri-apps/api/core";
import { t } from "../i18n";
import type { Category, KeybindField, LibraryModDto, ModKeybind } from "../types/ipc";
import { getModKeybinds, KNOWN_ZZZ_CHARACTERS, setModKeybind } from "../api/tauri";
import { Thumb } from "./Thumb";
import {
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
  onGoSettings: () => void;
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
    <div className="detail-keybinds">
      <h4 className="tactical-heading keybinds-heading">{t("library.swapKeys")}</h4>
      <ul className="keybind-list">
        {keybinds.map((kb) => {
          const detailTip = [
            `[${kb.section}]`,
            kb.file,
            ...kb.vars.map((v) => `${v.name} = ${v.values.join(",")}`),
          ].join("\n");

          return (
            <li key={`${kb.file}::${kb.section}`} className="keybind-row">
              <div className="keybind-main">
                <span className="keybind-label" title={detailTip}>
                  {kb.label}
                </span>
                <span className="keybind-keys">
                  {kb.key !== null && (
                    <span className="keybind-slot">
                      <button
                        type="button"
                        className={`keybind-btn mono-cell${isTarget(kb, "key") ? " is-capturing" : ""}`}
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
                          className="keybind-reset"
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
                    <span className="keybind-back-group">
                      <span className="keybind-tag">{t("library.keyBack")}</span>
                      <span className="keybind-slot">
                        <button
                          type="button"
                          className={`keybind-btn mono-cell${isTarget(kb, "back") ? " is-capturing" : ""}`}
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
                            className="keybind-reset"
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
      {edited && <p className="keybind-hint">{t("library.keybindF10Hint")}</p>}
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
    <svg className="icon icon-update" viewBox="0 0 20 20" role="img" aria-label={label}>
      <title>{label}</title>
      <path d="M10 2.5 16.5 9H12v8.5H8V9H3.5Z" fill="currentColor" />
    </svg>
  );
}

function ConflictIcon() {
  const label = t("library.badgeConflict");
  return (
    <svg className="icon icon-conflict" viewBox="0 0 20 20" role="img" aria-label={label}>
      <title>{label}</title>
      <path d="M10 2.5 18.5 17.5h-17Z" fill="none" stroke="currentColor" strokeWidth="2" />
      <path d="M10 8v4.5m0 1.5v1.5" stroke="currentColor" strokeWidth="2" />
    </svg>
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
    <div className="gallery">
      <div className="gallery-stage">
        {(mod.has_update || (mod.enabled && mod.conflicts.length > 0)) && (
          <div className="gallery-chips">
            {mod.has_update && <span className="badge badge-update">{t("library.badgeUpdate")}</span>}
            {mod.enabled && mod.conflicts.length > 0 && (
              <span className="badge badge-conflict">{t("library.badgeConflict")}</span>
            )}
          </div>
        )}
        <div
          ref={trackRef}
          className="gallery-track"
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
            <button
              type="button"
              className="btn nav-arrow prev"
              aria-label={t("library.prevPhoto")}
              aria-disabled={index <= 0 ? "true" : undefined}
              onClick={() => go(index - 1)}
            >
              <svg className="icon" viewBox="0 0 20 20" aria-hidden="true">
                <path d="m12.5 4-6 6 6 6" fill="none" stroke="currentColor" strokeWidth="2" />
              </svg>
            </button>
            <button
              type="button"
              className="btn nav-arrow next"
              aria-label={t("library.nextPhoto")}
              aria-disabled={index >= total - 1 ? "true" : undefined}
              onClick={() => go(index + 1)}
            >
              <svg className="icon" viewBox="0 0 20 20" aria-hidden="true">
                <path d="m7.5 4 6 6-6 6" fill="none" stroke="currentColor" strokeWidth="2" />
              </svg>
            </button>
            <span className="gallery-count tabular" aria-live="polite">
              {t("library.photoCounter", { current: index + 1, total })}
            </span>
          </>
        )}
      </div>
      {many && (
        <div className="thumbs">
          {photos.map((path, i) => (
            <button
              key={i}
              type="button"
              className="thumb-btn"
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
  onGoSettings,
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
  const showDashboard =
    selectedCharacter === ALL_FILTER && !normalizedQuery && quickFilter === null;
  const showBackToOverview =
    selectedCharacter === ALL_FILTER && (Boolean(normalizedQuery) || quickFilter !== null);

  // Reuse GameBanana category icon_url directly, matching Browse > Character skins.
  const characterIconMap = useMemo(() => {
    const grouped = new Map<string, LibraryModDto[]>();
    for (const mod of mods) {
      const charName = mod.character || UNSORTED_CHAR;
      if (charName.toLowerCase() === UNSORTED_CHAR.toLowerCase()) continue;
      const list = grouped.get(charName);
      if (list) list.push(mod);
      else grouped.set(charName, [mod]);
    }
    const map = new Map<string, string>();
    for (const [charName, charMods] of grouped.entries()) {
      const cat = matchCategory(charName, charMods, categories);
      if (cat?.icon_url) map.set(charName, cat.icon_url);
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
    <div className={`library-grid${showDashboard ? " is-dashboard" : ""}`}>
      {/* Column 1: Characters */}
      <aside className="lib-col lib-chars" aria-label={t("library.charactersHeader")}>
        <div className="col-header">
          <h2 className="tactical-heading col-title">{t("library.charactersHeader")}</h2>
        </div>

        <div className="char-search-wrap">
          <input
            type="search"
            className="tactical-input"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder={t("library.searchPlaceholder")}
            aria-label={t("library.searchPlaceholder")}
          />
        </div>

        <div className="char-list" role="listbox" aria-label={t("library.charactersHeader")}>
          <button
            type="button"
            role="option"
            aria-selected={selectedCharacter === ALL_FILTER}
            className={`char-row ${selectedCharacter === ALL_FILTER ? "is-selected" : ""}`}
            onClick={() => selectCharacterAndMod(ALL_FILTER)}
          >
            <span className="char-name">{t("library.allCharacters")}</span>
            <span className="char-count tabular">{totalCount}</span>
          </button>

          {characterCounts.map(([charName, count]) => {
            const isDropTarget = dropTargetChar === charName;
            const iconUrl = characterIconMap.get(charName);
            return (
              <button
                key={charName}
                type="button"
                role="option"
                aria-selected={selectedCharacter === charName}
                className={`char-row ${selectedCharacter === charName ? "is-selected" : ""} ${isDropTarget ? "is-drop-target" : ""}`}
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
                {iconUrl ? (
                  <img
                    className="cat-icon"
                    src={iconUrl}
                    alt=""
                    width={40}
                    height={40}
                    loading="lazy"
                    decoding="async"
                  />
                ) : (
                  <span className="cat-icon" aria-hidden="true" />
                )}
                <span className="char-name">{charName}</span>
                <span className="char-count tabular">{count}</span>
              </button>
            );
          })}

          <button
            type="button"
            role="option"
            aria-selected={selectedCharacter === UNSORTED_CHAR}
            className={`char-row char-unsorted ${selectedCharacter === UNSORTED_CHAR ? "is-selected" : ""} ${dropTargetChar === UNSORTED_CHAR ? "is-drop-target" : ""}`}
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
      <section className="lib-col lib-mods" aria-label={t("library.modsHeader")}>
        <div className="col-header col-header-split">
          <div className="col-title-group">
            <h2 className="tactical-heading col-title">{selectedHeaderLabel}</h2>
            <span className="count-pill tabular">
              {showDashboard ? mods.length : filteredMods.length}
            </span>
          </div>
          <div className="col-header-actions">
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
          <div className="lib-filter-bar">
            <span className="lib-filter-label">{filterBarLabel}</span>
            <button type="button" className="mini-btn" onClick={handleBackToOverview}>
              {t("library.backToOverview")}
            </button>
          </div>
        )}

        {!modsDirExists ? (
          <div className="empty-state">
            <h3 className="tactical-heading">{t("banner.missingDir.title")}</h3>
            <p className="empty-copy">{t("banner.missingDir.body")}</p>
            <button type="button" className="btn-primary" onClick={onGoSettings}>
              {t("banner.missingDir.cta")}
            </button>
          </div>
        ) : loading && mods.length === 0 ? (
          <div className="empty-state">
            <p className="empty-copy">{t("browse.loading")}</p>
          </div>
        ) : mods.length === 0 ? (
          <div className="empty-state">
            <h3 className="tactical-heading">{t("library.emptyTitle")}</h3>
            <p className="empty-copy">{t("library.emptyBody")}</p>
            <div className="empty-actions">
              <button type="button" className="btn-primary" onClick={onGoBrowse}>
                {t("library.emptyBrowse")}
              </button>
              <button type="button" className="action-btn" onClick={onImportArchives}>
                {t("action.import")}
              </button>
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
          <div className="empty-state">
            <p className="empty-copy">
              {t("library.filteredEmpty", { term: searchQuery.trim() || selectedHeaderLabel })}
            </p>
            <button type="button" className="action-btn" onClick={handleBackToOverview}>
              {t("library.clearFilter")}
            </button>
          </div>
        ) : (
          <div className="mod-list" role="list">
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
                  className={`mod-row${isSelected ? " is-selected" : ""}${mod.enabled ? "" : " is-off"}${draggingModId === mod.id ? " is-dragging" : ""}`}
                >
                  <button
                    type="button"
                    className="mod-main"
                    aria-current={isSelected ? "true" : undefined}
                    onClick={() => onSelectMod(mod.id)}
                  >
                    <span className="mod-text">
                      <span className="mod-title">{mod.display_name}</span>
                      {mod.meta?.file_name && (
                        <span className="mod-file" title={mod.meta.file_name}>
                          {mod.meta.file_name}
                        </span>
                      )}
                    </span>
                    {mod.group && <span className="mod-group">{mod.group}</span>}
                  </button>

                  {/* Above the click layer so tooltips show, so it selects the row itself */}
                  <span className="mod-flags" onClick={() => onSelectMod(mod.id)}>
                    {mod.has_update && <UpdateIcon />}
                    {mod.enabled && mod.conflicts.length > 0 && <ConflictIcon />}
                  </span>

                  <label className="switch-cell">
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
        <section className="lib-col lib-detail" aria-label={t("library.detailHeader")}>
        <div className="col-header">
          <h2 className="tactical-heading col-title">{t("library.detailHeader")}</h2>
        </div>

        {!selectedMod ? (
          <div className="empty-state">
            <p className="empty-copy">{t("library.selectMod")}</p>
          </div>
        ) : (
          <div className="detail-scroll">
            <Gallery key={`gallery:${selectedMod.id}`} mod={selectedMod} />

            <h3 className="detail-title">{selectedMod.meta?.title || selectedMod.display_name}</h3>

            {selectedMod.meta_corrupt && (
              <div className="inline-warn">{t("library.corruptMetaNote")}</div>
            )}

            <div className="detail-actions">
              <button
                type="button"
                className={selectedMod.enabled ? "action-btn" : "btn-primary"}
                onClick={() => {
                  if (!busyToggleIds.has(selectedMod.id)) onToggleMod(selectedMod);
                }}
                aria-disabled={busyToggleIds.has(selectedMod.id) ? "true" : undefined}
              >
                {selectedMod.enabled ? t("library.disableMod") : t("library.enableMod")}
              </button>

              {selectedMod.has_update && (
                <button
                  type="button"
                  className="btn-primary"
                  onClick={() => onUpdateMod(selectedMod.id)}
                  disabled={busyUpdateIds.has(selectedMod.id)}
                  aria-disabled={busyUpdateIds.has(selectedMod.id) ? "true" : undefined}
                >
                  {busyUpdateIds.has(selectedMod.id)
                    ? t("library.updating")
                    : t("library.updateNow")}
                </button>
              )}

              <button
                type="button"
                className="action-btn"
                onClick={() => onOpenModFolder(selectedMod.id)}
              >
                {t("library.openFolder")}
              </button>

              <button
                type="button"
                className="action-btn"
                onClick={() => onReinstallMod(selectedMod)}
                disabled={!selectedMod.meta?.gb_id || busyUpdateIds.has(selectedMod.id)}
                title={selectedMod.meta?.gb_id ? undefined : t("library.reinstallNoGb")}
              >
                {busyUpdateIds.has(selectedMod.id) ? t("library.updating") : t("library.reinstall")}
              </button>

              <button
                type="button"
                className="btn btn-danger"
                onClick={() => onDeleteMod(selectedMod)}
                disabled={busyToggleIds.has(selectedMod.id) || busyUpdateIds.has(selectedMod.id)}
              >
                {t("library.deleteMod")}
              </button>
            </div>

            <dl className="meta">
              <dt>{t("library.fieldCharacter")}</dt>
              <dd>
                <select
                  className="tactical-select"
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
                </select>
              </dd>

              <dt>{t("library.fieldAuthor")}</dt>
              <dd>{selectedMod.meta?.author || "-"}</dd>

              {selectedMod.meta?.file_name && (
                <>
                  <dt>{t("library.fieldSourceFile")}</dt>
                  <dd className="mono-cell">{selectedMod.meta.file_name}</dd>
                </>
              )}

              <dt>{t("library.fieldVersion")}</dt>
              <dd className="mono-cell">{selectedMod.meta?.version || "-"}</dd>

              <dt>{t("library.fieldFolderId")}</dt>
              <dd className="mono-cell">{selectedMod.id}</dd>
            </dl>

            <SwapKeys key={`keys:${selectedMod.id}`} mod={selectedMod} />

            {selectedMod.conflicts.length > 0 && (
              <div className="detail-conflicts">
                <h4 className="tactical-heading conflicts-heading">
                  {t("library.conflictsTitle", { count: selectedMod.conflicts.length })}
                </h4>
                <ul className="conflict-list">
                  {selectedMod.conflicts.map((c) => (
                    <li key={c.mod_id} className="conflict-item">
                      <div className="conflict-mod-id">{c.mod_id}</div>
                      <div className="conflict-hashes tabular">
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
