export type ContentMode = "show" | "blur" | "hide";

const KEY = "zmm.contentMode";

export function loadContentMode(): ContentMode {
  try {
    const v = localStorage.getItem(KEY);
    if (v === "show" || v === "blur" || v === "hide") return v;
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
