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

const tileMotion =
  "[transition:border-color_var(--dur)_var(--ease),background-color_var(--dur)_var(--ease),scale_var(--dur-fast)_ease-out] has-[h3>button:active]:scale-[0.985]";

// Tile shells shared by the Browse tiles and their skeletons. Card children carry mx-2, mini-card children mx-1.5.
export const browseTile = {
  card: `relative grid content-start gap-1.5 rounded-lg border border-border bg-card p-[4px] pb-3 [content-visibility:auto] [contain-intrinsic-size:auto_18rem] hover:border-(color:--border-strong) hover:bg-popover focus-within:border-(color:--border-strong) focus-within:bg-popover ${tileMotion}`,
  miniCard: `group relative grid min-w-0 content-start gap-1.5 rounded-lg border border-border bg-background p-[4px] pb-2 hover:border-(color:--border-strong) hover:bg-popover ${tileMotion}`,
  hero: `group relative grid aspect-[16/7] overflow-hidden rounded-lg border border-border bg-background *:[grid-area:1/1] hover:border-(color:--border-strong) ${tileMotion}`,
  heroes: "grid gap-(--space-4) @min-[40rem]:grid-cols-2",
  thumbWrap: "relative overflow-hidden rounded-sm bg-muted",
  // Children are the snap pages; Rail's JS reads their offsetLeft. Container = the trend panel.
  rail: "flex gap-(--space-4) overflow-x-auto snap-x snap-mandatory scroll-smooth overscroll-x-contain p-[2px] [scrollbar-width:none] focus-visible:-outline-offset-2 motion-reduce:scroll-auto *:shrink-0 *:basis-full *:snap-start @min-[30rem]:*:basis-[calc((100%_-_var(--space-4))/2)] @min-[50rem]:*:basis-[calc((100%_-_2*var(--space-4))/3)] @min-[70rem]:*:basis-[calc((100%_-_3*var(--space-4))/4)]",
};

export function BrowseCardSkeleton() {
  return (
    <article className={`${browseTile.card} pointer-events-none`} data-loading="" aria-hidden="true">
      <div className={browseTile.thumbWrap}>
        <div className="thumb sk-b" />
      </div>
      <div className="sk-line sk-t mx-2" style={{ width: "86%" }} />
      <div className="sk-line sk-t mx-2" style={{ width: "52%" }} />
      <div className="sk-line sk-t sk-sm mx-2" style={{ width: "68%" }} />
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
      <div className={browseTile.heroes}>
        {Array.from({ length: shape.heroes }, (_, i) => (
          <div key={`hsk-${i}`} className={`${browseTile.hero} sk-b`} />
        ))}
      </div>
      {shape.rail > 0 && (
        <div className="relative mt-(--space-4)">
          <div className={browseTile.rail}>
            {Array.from({ length: shape.rail }, (_, i) => (
              <div key={`rsk-${i}`} className={browseTile.miniCard}>
                <div className={browseTile.thumbWrap}>
                  <div className="thumb sk-b" />
                </div>
                <div className="sk-line sk-t mx-1.5" style={{ width: "82%" }} />
                <div className="sk-line sk-t sk-sm mx-1.5" style={{ width: "54%" }} />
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
