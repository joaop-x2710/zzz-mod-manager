const STORAGE_BROWSE_HOME = "zmm:skel:browse-home";
const STORAGE_BROWSE_LIST = "zmm:skel:browse-list";
const STORAGE_PROFILE = "zmm:skel:profile";

export interface BrowseHomeShape {
  heroes: number;
  rail: number;
  liked: number;
}

export interface BrowseListShape {
  count: number;
}

export interface ProfileShape {
  previews: number;
  paragraphs: number;
  tab: "overview" | "changelog" | "files";
}

const DEFAULT_HOME: BrowseHomeShape = { heroes: 2, rail: 4, liked: 12 };
const DEFAULT_LIST: BrowseListShape = { count: 12 };
const DEFAULT_PROFILE: ProfileShape = { previews: 4, paragraphs: 4, tab: "overview" };

function clamp(n: number, min: number, max: number): number {
  return Number.isFinite(n) ? Math.min(max, Math.max(min, Math.round(n))) : min;
}

function readJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<T>;
    return { ...fallback, ...parsed };
  } catch {
    return fallback;
  }
}

function writeJson<T>(key: string, value: T): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Storage quota or private mode: ignore silently.
  }
}

export function loadBrowseHomeShape(): BrowseHomeShape {
  const s = readJson(STORAGE_BROWSE_HOME, DEFAULT_HOME);
  return {
    heroes: clamp(s.heroes, 1, 2),
    rail: clamp(s.rail, 0, 8),
    liked: clamp(s.liked, 4, 24),
  };
}

export function saveBrowseHomeShape(partial: Partial<BrowseHomeShape>): void {
  const current = loadBrowseHomeShape();
  writeJson(STORAGE_BROWSE_HOME, {
    heroes: partial.heroes !== undefined ? clamp(partial.heroes, 1, 2) : current.heroes,
    rail: partial.rail !== undefined ? clamp(partial.rail, 0, 8) : current.rail,
    liked: partial.liked !== undefined ? clamp(partial.liked, 4, 24) : current.liked,
  });
}

export function loadBrowseListShape(): BrowseListShape {
  const s = readJson(STORAGE_BROWSE_LIST, DEFAULT_LIST);
  return { count: clamp(s.count, 4, 36) };
}

export function saveBrowseListShape(count: number): void {
  if (count <= 0) return;
  writeJson(STORAGE_BROWSE_LIST, { count: clamp(count, 4, 36) });
}

export function loadProfileShape(): ProfileShape {
  const s = readJson(STORAGE_PROFILE, DEFAULT_PROFILE);
  const tab = s.tab === "changelog" || s.tab === "files" ? s.tab : "overview";
  return {
    previews: clamp(s.previews, 0, 8),
    paragraphs: clamp(s.paragraphs, 2, 7),
    tab,
  };
}

export function saveProfileShape(shape: Partial<ProfileShape>): void {
  const current = loadProfileShape();
  writeJson(STORAGE_PROFILE, {
    previews: shape.previews !== undefined ? clamp(shape.previews, 0, 8) : current.previews,
    paragraphs: shape.paragraphs !== undefined ? clamp(shape.paragraphs, 2, 7) : current.paragraphs,
    tab: shape.tab ?? current.tab,
  });
}

export function BrowseCardSkeleton() {
  return (
    <article className="card is-skeleton" data-loading="" aria-hidden="true">
      <div className="thumb-wrap">
        <div className="thumb sk-b" />
      </div>
      <div className="sk-line sk-t" style={{ width: "86%" }} />
      <div className="sk-line sk-t short" style={{ width: "52%" }} />
      <div className="sk-line sk-t sk-sm" style={{ width: "68%" }} />
    </article>
  );
}

export function BrowseGridSkeleton({ count }: { count: number }) {
  return (
    <>
      {Array.from({ length: count }, (_, i) => (
        <BrowseCardSkeleton key={`sk-${i}`} />
      ))}
    </>
  );
}

export function BrowseTrendingSkeleton({ shape }: { shape: BrowseHomeShape }) {
  return (
    <div data-loading="" aria-busy="true" aria-hidden="true">
      <div className="heroes">
        {Array.from({ length: shape.heroes }, (_, i) => (
          <div key={`hsk-${i}`} className="hero sk-b" />
        ))}
      </div>
      {shape.rail > 0 && (
        <div className="rail-wrap" style={{ marginTop: "var(--space-4)" }}>
          <div className="rail">
            {Array.from({ length: shape.rail }, (_, i) => (
              <div key={`rsk-${i}`} className="mini-card">
                <div className="thumb-wrap">
                  <div className="thumb sk-b" />
                </div>
                <div className="sk-line sk-t" style={{ width: "82%" }} />
                <div className="sk-line sk-t sk-sm" style={{ width: "54%" }} />
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

export function ProfileSkeleton({ shape }: { shape: ProfileShape }) {
  const lineWidths = ["94%", "88%", "76%", "91%", "64%", "84%", "58%"];
  return (
    <div className="drawer-body" data-loading="" aria-busy="true" aria-hidden="true">
      <div className="pf-meta">
        <div className="profile-meta-bar">
          <span className="sk-pill sk-b" style={{ width: "10rem" }} />
          <span className="sk-pill sk-b" style={{ width: "8.5rem" }} />
        </div>
        <div className="pf-chips">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="pf-chip sk-b" style={{ width: "8.25rem", height: "2.25rem" }} />
          ))}
        </div>
      </div>

      <div className="profile-preview-section">
        <div className="profile-preview-stage thumb sk-b" />
        <div className="pf-row">
          <div className="profile-preview-strip">
            {Array.from({ length: Math.max(1, shape.previews) }, (_, i) => (
              <div key={i} className="strip-thumb-btn sk-b" />
            ))}
          </div>
          <div className="pf-dl">
            <div className="sk-b pf-dl-btn" style={{ borderRadius: "var(--radius-md)" }} />
            <div className="sk-line sk-sm sk-b" style={{ width: "9rem", justifySelf: "center" }} />
          </div>
        </div>
      </div>

      <div className="pf-tabs">
        <span className="sk-tab sk-b" style={{ width: "5.5rem" }} />
        <span className="sk-tab sk-b" style={{ width: "6.5rem" }} />
        <span className="sk-tab sk-b" style={{ width: "4.75rem" }} />
      </div>

      <div className="pf-panel">
        <div className="profile-description sk-desc">
          {Array.from({ length: shape.paragraphs }, (_, i) => (
            <div
              key={i}
              className="sk-line sk-b"
              style={{ width: lineWidths[i % lineWidths.length] }}
            />
          ))}
        </div>
      </div>
    </div>
  );
}
