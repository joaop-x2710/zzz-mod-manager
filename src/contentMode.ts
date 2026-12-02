export type ContentMode = "show" | "blur" | "hide" | "only";

const KEY = "zmm.contentMode";

export function loadContentMode(): ContentMode {
  try {
    const v = localStorage.getItem(KEY);
    if (v === "show" || v === "blur" || v === "hide" || v === "only") return v;
  } catch {
    // Storage can be blocked; fall back to the default.
  }
  return "blur";
}

export function saveContentMode(m: ContentMode): void {
  try {
    localStorage.setItem(KEY, m);
  } catch {
    // Not persisted this session; the in-memory state still applies.
  }
}

// Content Rating codes seen on GameBanana; codes found later are learned into zmm.ratingLabels.
export const KNOWN_RATINGS: Record<string, string> = {
  sa: "Skimpy Attire",
  st: "Sexual Themes",
  sc: "Sexual Content",
  pn: "Partial Nudity",
  nu: "Full Nudity",
  ft: "Fetishistic",
};

const OFF_KEY = "zmm.ratingOff";
const LABELS_KEY = "zmm.ratingLabels";

// Unchecked categories are stored, so a newly learned code starts checked.
export function loadRatingOff(): Set<string> {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(OFF_KEY) ?? "[]");
    if (Array.isArray(v)) return new Set(v.filter((c): c is string => typeof c === "string"));
  } catch {
    // Storage blocked or corrupt; nothing unchecked.
  }
  return new Set();
}

export function saveRatingOff(off: Set<string>): void {
  try {
    localStorage.setItem(OFF_KEY, JSON.stringify([...off]));
  } catch {
    // Not persisted this session; the in-memory state still applies.
  }
}

export function loadRatingLabels(): Record<string, string> {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(LABELS_KEY) ?? "{}");
    if (v && typeof v === "object" && !Array.isArray(v)) {
      return Object.fromEntries(Object.entries(v).filter((e): e is [string, string] => typeof e[1] === "string"));
    }
  } catch {
    // Storage blocked or corrupt; only the known list.
  }
  return {};
}

export function saveRatingLabels(labels: Record<string, string>): void {
  try {
    localStorage.setItem(LABELS_KEY, JSON.stringify(labels));
  } catch {
    // Not persisted this session; the in-memory state still applies.
  }
}
