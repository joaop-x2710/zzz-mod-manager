import { memo, useCallback, useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { t } from "../i18n";
import type { Category, ModSummary, Page, RootCategory, SortOption } from "../types/ipc";
import {
  gbCharacters,
  gbContentRatings,
  gbDownloadCounts,
  gbList,
  gbListFeatured,
  gbProfile,
  gbRootCategories,
  gbTrending,
} from "../api/tauri";
import { formatError, sanitizeHtmlToText } from "../utils/format";
import type { ContentMode } from "../contentMode";
import { cn } from "../lib/utils";
import { Thumb } from "./Thumb";
import { Badge } from "./ui/badge";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import { Select } from "./ui/select";
import { TabIndicator } from "./ui/TabIndicator";
import {
  browseTile,
  BrowseGridSkeleton,
  BrowseTrendingSkeleton,
  loadBrowseHomeShape,
  loadBrowseListShape,
  saveBrowseHomeShape,
  saveBrowseListShape,
} from "./ui/AdaptiveSkeleton";

interface BrowseViewProps {
  categories: Category[];
  installedGbIds: Set<number>;
  updateGbIds: Set<number>;
  contentMode: ContentMode;
  ratingOff: Set<string>;
  onLearnRatingLabels: (labels: Record<string, string>) => void;
  onOpenProfile: (modId: number) => void;
  onError: (msg: string) => void;
}

// Root categories that have a character list (Character Skins, Bangboo Skins).
const SKIN_ROOTS = new Set([30305, 30702]);
const CHARACTER_SKINS = 30305;
const MAX_LOAD_MORE = 3;

type View = "home" | "all" | number;
// One pill per card: Update wins over Installed.
type Status = "update" | "installed" | null;
type StatusOf = (id: number) => Status;

// Shared by cards, heroes and the rail: what each tile needs to render.
interface Tile {
  id: number;
  name: string;
  submitter: string;
  likes: number;
  image: string | null;
  thumb: string | null;
  visibility: string;
}

interface Filter {
  mode: ContentMode;
  revealed: Set<number>;
  reveal: (id: number) => void;
  off: Set<string>;
  ratings: Map<number, string[]>;
  want: (ids: number[]) => void;
  waiting: (id: number) => boolean;
  wantDownloads: (ids: number[]) => void;
}
// Real counts from profiles (listings carry none). Missing = pending, null = failed.
// Kept out of Filter so a count landing does not re-run every filter effect.
type Downloads = Map<number, number | null>;

// The one sensitivity rule. No ratings yet (pending, failed, never fetched or empty) falls back to visibility.
function isSensitive(f: Filter, id: number, visibility: string): boolean {
  if (visibility === "show") return false;
  if (f.off.size === 0) return true;
  const codes = f.ratings.get(id);
  return !codes?.length || codes.some((c) => !f.off.has(c));
}
function isOnlyMatch(f: Filter, id: number, visibility: string): boolean {
  if (visibility === "show") return false;
  if (f.off.size === 0) return true;
  const codes = f.ratings.get(id);
  return Boolean(codes?.length && codes.some((c) => !f.off.has(c)));
}
const isHidden = (f: Filter, id: number, visibility: string) =>
  f.mode === "hide" ? isSensitive(f, id, visibility) : f.mode === "only" ? !isOnlyMatch(f, id, visibility) : false;
const isBlurred = (f: Filter, id: number, visibility: string) =>
  f.mode === "blur" && isSensitive(f, id, visibility) && !f.revealed.has(id);
const ratedIds = (mods: ModSummary[]) => mods.filter((m) => m.visibility !== "show" && m.has_content_ratings).map((m) => m.id);

// Ratings only come from profiles: fetched in the background, 10 per call, only while a category is unchecked.
function useRatings(off: Set<string>, mode: ContentMode, onLabels: (labels: Record<string, string>) => void) {
  const [ratings, setRatings] = useState<Map<number, string[]>>(() => new Map());
  const [settled, setSettled] = useState(0);
  const askedRef = useRef(new Set<number>());
  const inflightRef = useRef(new Set<number>());
  const labelsRef = useRef(onLabels);
  labelsRef.current = onLabels;
  const active = off.size > 0 && mode !== "show";

  const want = useCallback(
    (ids: number[]) => {
      if (!active) return;
      const todo = [...new Set(ids)].filter((id) => !askedRef.current.has(id));
      if (todo.length === 0) return;
      for (const id of todo) {
        askedRef.current.add(id);
        inflightRef.current.add(id);
      }
      setSettled((n) => n + 1);
      // Sequential so thumbnails and listing pages still get slots in the shared rate limiter.
      void (async () => {
        for (let i = 0; i < todo.length; i += 10) {
          const chunk = todo.slice(i, i + 10);
          try {
            const res = await gbContentRatings(chunk);
            setRatings((prev) => {
              const next = new Map(prev);
              for (const r of res) next.set(r.id, r.ratings.map((x) => x.code));
              return next;
            });
            labelsRef.current(Object.fromEntries(res.flatMap((r) => r.ratings.map((x) => [x.code, x.label]))));
            const got = new Set(res.map((r) => r.id));
            // Left out by the backend: ask again on the next items change.
            for (const id of chunk) if (!got.has(id)) askedRef.current.delete(id);
          } catch {
            for (const id of chunk) askedRef.current.delete(id);
          }
          for (const id of chunk) inflightRef.current.delete(id);
          setSettled((n) => n + 1);
        }
      })();
    },
    [active],
  );
  const waiting = useCallback((id: number) => inflightRef.current.has(id), []);

  return { ratings, want, waiting, settled };
}

// Download counts also only come from profiles. Separate from useRatings so it never touches Hide's `waiting`.
function useDownloads() {
  const [downloads, setDownloads] = useState<Map<number, number | null>>(() => new Map());
  const askedRef = useRef(new Set<number>());
  const queueRef = useRef<number[]>([]);

  // Calls in the same tick (Trending + Most liked effects of one commit) share one request.
  const wantDownloads = useCallback((ids: number[]) => {
    const fresh = [...new Set(ids)].filter((id) => !askedRef.current.has(id));
    if (fresh.length === 0) return;
    for (const id of fresh) askedRef.current.add(id);
    if (queueRef.current.push(...fresh) > fresh.length) return;
    queueMicrotask(() => {
      const todo = queueRef.current;
      queueRef.current = [];
      for (let i = 0; i < todo.length; i += 50) {
        const chunk = todo.slice(i, i + 50);
        void gbDownloadCounts(chunk)
          .catch(() => [])
          .then((res) => {
            const got = new Map(res.map((r) => [r.id, r.download_count]));
            setDownloads((prev) => {
              const next = new Map(prev);
              for (const id of chunk) next.set(id, got.get(id) ?? null);
              return next;
            });
          });
      }
    });
  }, []);

  return { downloads, wantDownloads };
}

const fold = (s: string) => s.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase().trim();
const num = (n: number) => n.toLocaleString("en-US");

const catBtn =
  "flex min-h-(--row-sm) w-full items-center gap-2.5 rounded-md px-2 text-start text-(length:--text-md) text-muted-foreground [transition:background-color_var(--dur)_var(--ease),color_var(--dur)_var(--ease)] hover:bg-accent hover:text-foreground focus-visible:-outline-offset-2 aria-pressed:bg-(--accent-strong) aria-pressed:font-medium aria-pressed:text-foreground";
const catTab =
  "relative min-h-(--colhead-h) px-3.5 font-sans text-(length:--text-md) font-medium whitespace-nowrap text-muted-foreground [transition:color_var(--dur)_var(--ease)] hover:text-foreground focus-visible:-outline-offset-2 aria-[current=page]:font-semibold aria-[current=page]:text-foreground";
const headingClass = "text-(length:--text-xl) font-semibold text-foreground";
const linkBtn =
  "inline-flex min-h-(--control-sm) items-center px-(--space-2) text-(length:--text-sm) font-medium text-muted-foreground underline-offset-[0.2em] [transition:color_var(--dur)_var(--ease)] hover:text-foreground hover:underline active:scale-97";
const homeHead = "flex items-baseline gap-(--space-3)";
const gridClass = "grid grid-cols-[repeat(auto-fill,minmax(clamp(14rem,16vw,18rem),1fr))] gap-(--space-4)";
const emptyState = "flex flex-1 flex-col items-center justify-center gap-(--space-3) p-(--space-6) text-center";
const emptyCopy = "max-w-[28rem] text-(length:--text-sm) text-muted-foreground";
// The title button covers the whole tile through ::after; Review and the pill sit above it.
const openBtn =
  "flex min-h-[2.3em] w-full items-start text-start after:absolute after:inset-0 after:content-[''] focus-visible:outline-none focus-visible:after:outline-2 focus-visible:after:outline-solid focus-visible:after:-outline-offset-2 focus-visible:after:outline-ring";
const titleText =
  "min-w-0 font-sans text-(length:--text-md) leading-[1.3] font-semibold tracking-[-0.005em] text-foreground [transition:color_var(--dur)_var(--ease)]";
// Sensitive tiles keep a fixed blur; the rest zoom their thumb on hover.
const thumbFx = (blurred: boolean) =>
  blurred
    ? "[&_.thumb-img]:scale-110 [&_.thumb-img]:blur-[14px] [&_.thumb-img]:brightness-70"
    : "motion-safe:[&:hover_.thumb-img]:scale-[1.03]";

const remPx = () => parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;

// Cards to fill the scroll viewport plus one row, from the same metrics as gridClass.
function batchSize(el: HTMLElement | null): number {
  if (!el) return 12;
  const rem = remPx();
  const gap = rem;
  const width = el.clientWidth - 2 * rem;
  const cols = Math.max(1, Math.floor((width + gap) / (16 * rem + gap)));
  const colW = (width - (cols - 1) * gap) / cols;
  const rowH = (colW * 10) / 16 + 6 * rem + gap;
  const rows = Math.ceil(el.clientHeight / rowH) + 1;
  return Math.min(50, Math.max(12, cols * rows));
}

function summaryTile(m: ModSummary): Tile {
  const img = m.image_urls[0];
  return {
    id: m.id,
    name: m.name,
    submitter: m.submitter_name,
    likes: m.like_count,
    image: img?.file_800 ?? img?.file_530 ?? m.thumb_url,
    thumb: m.thumb_url,
    visibility: m.visibility,
  };
}

interface Feed {
  items: ModSummary[];
  lastBatch: ModSummary[];
  done: boolean;
  loading: boolean;
  error: string | null;
}
const EMPTY_FEED: Feed = { items: [], lastBatch: [], done: false, loading: false, error: null };

const MAX_FILTER_AUTO_PAGES = 5;

// Paged GameBanana feed. Resets when `key` changes; answers from an older key are dropped.
function useFeed(
  key: string,
  fetchPage: (page: number, perPage: number) => Promise<Page<ModSummary>>,
  getPerPage: () => number,
  filter: Filter,
) {
  const filtering = filter.mode === "hide" || filter.mode === "only";
  const filterRef = useRef(filter);
  filterRef.current = filter;
  const [feed, setFeed] = useState<Feed>(EMPTY_FEED);
  const genRef = useRef(0);
  const busyRef = useRef(false);
  const pageRef = useRef(0);
  // perPage is fixed per feed: pages are page x perPage, a resize mid-scroll would skip mods.
  const perPageRef = useRef(12);
  const autoPagesRef = useRef(0);
  const fetchRef = useRef(fetchPage);
  fetchRef.current = fetchPage;
  const perPageFn = useRef(getPerPage);
  perPageFn.current = getPerPage;

  const loadNext = useCallback(() => {
    if (busyRef.current) return;
    busyRef.current = true;
    const gen = genRef.current;
    if (pageRef.current === 0) perPageRef.current = perPageFn.current();
    setFeed((f) => ({ ...f, loading: true, error: null }));
    fetchRef
      .current(pageRef.current + 1, perPageRef.current)
      .then((res) => {
        if (gen !== genRef.current) return;
        pageRef.current += 1;
        setFeed((f) => {
          const seen = new Set(f.items.map((m) => m.id));
          const fresh = res.records.filter((m) => !seen.has(m.id));
          return {
            items: [...f.items, ...fresh],
            lastBatch: fresh,
            done: res.is_completed || res.records.length === 0,
            loading: false,
            error: null,
          };
        });
      })
      .catch((err) => {
        if (gen !== genRef.current) return;
        setFeed((f) => ({ ...f, loading: false, error: formatError(err) }));
      })
      .finally(() => {
        if (gen === genRef.current) busyRef.current = false;
      });
  }, []);

  useEffect(() => {
    genRef.current += 1;
    busyRef.current = false;
    pageRef.current = 0;
    targetRef.current = 0;
    autoPagesRef.current = 0;
    setFeed(EMPTY_FEED);
    loadNext();
  }, [key, loadNext]);

  // Hide mode: most pages are mostly sensitive, so keep fetching until the user's request
  // (initial load or one Load more) has added about perPage visible mods.
  const shown = (items: ModSummary[]) =>
    items.filter((m) => !isHidden(filterRef.current, m.id, m.visibility)).length;
  const itemsRef = useRef<ModSummary[]>([]);
  itemsRef.current = feed.items;
  const targetRef = useRef(0);
  // Declared before the fill effect so the ids are in flight when it checks `waiting`.
  useEffect(() => filter.want(ratedIds(feed.items)), [feed.items, filter.want]);
  // Counts never delay the listing: not while a page loads, and not for cards Hide is still deciding on.
  useEffect(() => {
    if (feed.loading) return;
    const visible = feed.items.filter((m) => !isHidden(filter, m.id, m.visibility) && !(filtering && filter.waiting(m.id)));
    filter.wantDownloads(visible.map((m) => m.id));
  }, [feed.items, feed.loading, filter, filtering]);
  useEffect(() => {
    if (!filtering || feed.loading || feed.done || feed.error || feed.lastBatch.length === 0) return;
    // Pending ratings count as hidden; paging on while they load would pull pages nobody sees.
    if (feed.items.some((m) => filter.waiting(m.id))) return;
    if (shown(feed.items) < Math.max(targetRef.current, perPageRef.current) && autoPagesRef.current < MAX_FILTER_AUTO_PAGES) {
      autoPagesRef.current += 1;
      loadNext();
    }
  }, [feed, filtering, filter, loadNext]);

  const loadMore = useCallback(() => {
    targetRef.current = shown(itemsRef.current) + perPageRef.current;
    autoPagesRef.current = 0;
    loadNext();
  }, [loadNext]);

  return { feed, loadNext: loadMore, perPage: perPageRef.current };
}

export function BrowseView({
  categories,
  installedGbIds,
  updateGbIds,
  contentMode,
  ratingOff,
  onLearnRatingLabels,
  onOpenProfile,
  onError,
}: BrowseViewProps) {
  const [roots, setRoots] = useState<RootCategory[]>([]);
  const [view, setView] = useState<View>("home");
  const [charId, setCharId] = useState<number | null>(null);
  const [chars, setChars] = useState<Record<number, Category[]>>({});
  const [sort, setSort] = useState<SortOption>("Recent");
  const [searchDraft, setSearchDraft] = useState("");
  const [searchApplied, setSearchApplied] = useState("");
  const [revealed, setRevealed] = useState<Set<number>>(() => new Set());
  const scrollRef = useRef<HTMLDivElement>(null);

  const { ratings, want, waiting, settled } = useRatings(ratingOff, contentMode, onLearnRatingLabels);
  const { downloads, wantDownloads } = useDownloads();
  const reveal = useCallback((id: number) => setRevealed((prev) => new Set(prev).add(id)), []);
  const filter = useMemo<Filter>(
    () => ({
      mode: contentMode,
      revealed,
      reveal,
      off: ratingOff,
      ratings,
      want,
      waiting,
      wantDownloads,
    }),
    // `settled` makes a new filter when requests start or end, so `waiting` is read again.
    [contentMode, revealed, reveal, ratingOff, ratings, want, waiting, settled, wantDownloads],
  );

  useEffect(() => {
    void gbRootCategories()
      .then(setRoots)
      .catch((err) => onError(formatError(err)));
  }, [onError]);

  const isSkinRoot = typeof view === "number" && SKIN_ROOTS.has(view);
  const charList = typeof view === "number" ? (view === CHARACTER_SKINS && categories.length ? categories : chars[view]) : undefined;

  useEffect(() => {
    if (!isSkinRoot || typeof view !== "number" || charList) return;
    let cancelled = false;
    void gbCharacters(view)
      .then((list) => !cancelled && setChars((prev) => ({ ...prev, [view]: list })))
      .catch((err) => !cancelled && onError(formatError(err)));
    return () => {
      cancelled = true;
    };
  }, [isSkinRoot, view, charList, onError]);

  // Debounce live typing into searchApplied.
  useEffect(() => {
    const next = searchDraft.trim();
    if (next === searchApplied) return;
    const timer = window.setTimeout(() => setSearchApplied(next), 350);
    return () => window.clearTimeout(timer);
  }, [searchDraft, searchApplied]);

  const setSearch = (term: string) => {
    setSearchDraft(term);
    setSearchApplied(term);
  };

  const openView = (next: View, nextSort: SortOption = sort) => {
    setView(next);
    setCharId(null);
    setSort(nextSort);
    setSearch("");
    scrollRef.current?.scrollTo({ top: 0 });
  };

  const rootName = typeof view === "number" ? roots.find((r) => r.id === view)?.name ?? "" : t("browse.allMods");
  const charName = charId !== null ? charList?.find((c) => c.id === charId)?.name : undefined;
  const title = charName ?? rootName;
  const categoryId = charId ?? (typeof view === "number" ? view : null);
  const statusOf: StatusOf = (id) => (updateGbIds.has(id) ? "update" : installedGbIds.has(id) ? "installed" : null);

  return (
    <div
      className={cn(
        "grid h-full min-h-0 flex-1 *:min-h-0 *:min-w-0",
        isSkinRoot ? "grid-cols-[clamp(13rem,15vw,17rem)_minmax(0,1fr)]" : "grid-cols-[minmax(0,1fr)]",
      )}
    >
      {isSkinRoot && (
        <CharList
          key={view}
          chars={charList}
          selectedId={charId}
          onSelect={(id) => {
            setCharId(id);
            scrollRef.current?.scrollTo({ top: 0 });
          }}
          onSearchMods={(term) => {
            setCharId(null);
            setSearch(term);
          }}
        />
      )}

      <div className="flex min-w-0 flex-col">
        <nav
          className="flex gap-1 overflow-x-auto border-b border-border bg-background px-(--space-4)"
          aria-label={t("browse.categoriesHeader")}
        >
          <button
            type="button"
            className={catTab}
            aria-current={view === "home" ? "page" : undefined}
            onClick={() => openView("home")}
          >
            <span className="tab-label" data-text={t("browse.home")}>
              {t("browse.home")}
            </span>
            {view === "home" && <TabIndicator layoutId="browse-cat-ind" />}
          </button>
          {roots.map((r) => (
            <button
              key={r.id}
              type="button"
              className={catTab}
              aria-current={view === r.id ? "page" : undefined}
              onClick={() => openView(r.id)}
            >
              <span className="tab-label" data-text={r.name}>
                {r.name}
              </span>
              {view === r.id && <TabIndicator layoutId="browse-cat-ind" />}
            </button>
          ))}
        </nav>

        <div className="min-h-0 flex-1 overflow-auto scroll-smooth" ref={scrollRef}>
          {view === "home" ? (
            <Home
              scrollRef={scrollRef}
              filter={filter}
              downloads={downloads}
              statusOf={statusOf}
              onOpen={onOpenProfile}
              onBrowseAll={() => openView("all", "MostLiked")}
            />
          ) : (
            <Listing
              scrollRef={scrollRef}
              title={title}
              categoryId={categoryId}
              sort={sort}
              search={searchApplied}
              searchDraft={searchDraft}
              filter={filter}
              downloads={downloads}
              statusOf={statusOf}
              onOpen={onOpenProfile}
              onSort={setSort}
              onSearchDraft={setSearchDraft}
              onSearchSubmit={() => setSearch(searchDraft.trim())}
              onClearSearch={() => setSearch("")}
              onShowAll={() => (charId !== null ? setCharId(null) : openView("all"))}
            />
          )}
        </div>
      </div>
    </div>
  );
}

function CharList({
  chars,
  selectedId,
  onSelect,
  onSearchMods,
}: {
  chars: Category[] | undefined;
  selectedId: number | null;
  onSelect: (id: number | null) => void;
  onSearchMods: (term: string) => void;
}) {
  const [query, setQuery] = useState("");
  const q = fold(query);
  const matches = (chars ?? []).filter((c) => fold(c.name).includes(q));
  const term = query.trim();

  return (
    <aside className="overflow-auto border-e border-border bg-background" aria-label={t("browse.charFilterLabel")}>
      <div className="sticky top-0 z-1 border-b border-border bg-background p-(--space-3)">
        <Input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && matches[0]) onSelect(matches[0].id);
          }}
          placeholder={t("browse.charFilterPlaceholder")}
          aria-label={t("browse.charFilterLabel")}
          autoComplete="off"
        />
      </div>
      <ul className="min-h-0 flex-1 overflow-y-auto p-(--space-2)">
        <li>
          <button type="button" className={catBtn} aria-pressed={selectedId === null} onClick={() => onSelect(null)}>
            <span className="char-name">{t("browse.allChars")}</span>
          </button>
        </li>
        {matches.map((c) => (
          <li key={c.id}>
            <button type="button" className={catBtn} aria-pressed={selectedId === c.id} onClick={() => onSelect(c.id)}>
              {c.icon_url ? <CharIcon src={c.icon_url} /> : <span className="cat-icon" aria-hidden="true" />}
              <span className="char-name">{c.name}</span>
              {c.item_count !== null && <span className="char-count">{num(c.item_count)}</span>}
            </button>
          </li>
        ))}
      </ul>
      {chars && term && matches.length === 0 && (
        <div className="grid gap-(--space-3) p-(--space-4) text-(length:--text-sm) text-muted-foreground">
          <p>{t("browse.charFilterEmpty", { term })}</p>
          <Button variant="outline" className="text-start whitespace-normal" onClick={() => onSearchMods(term)}>
            {t("browse.charFilterSearchMods", { term })}
          </Button>
        </div>
      )}
    </aside>
  );
}

// Icons below 50px natural size are capped at 2rem so they are not upscaled into mush.
function CharIcon({ src }: { src: string }) {
  const [small, setSmall] = useState(false);
  return (
    <img
      className={`cat-icon${small ? " is-small" : ""}`}
      src={src}
      alt=""
      width={40}
      height={40}
      loading="lazy"
      decoding="async"
      onLoad={(e) => setSmall(e.currentTarget.naturalWidth < 50)}
    />
  );
}

// Cards get plain values, not the Filter, so memo skips them when another card's state changes.
interface TileProps {
  tile: Tile;
  blurred: boolean;
  dl: number | null | undefined;
  status: Status;
  onReveal: (id: number) => void;
  onOpen: (id: number) => void;
}

function ReviewButton({
  id,
  name,
  className,
  onReveal,
}: {
  id: number;
  name: string;
  className?: string;
  onReveal: (id: number) => void;
}) {
  return (
    <Button
      variant="outline"
      className={cn(
        "absolute inset-0 z-2 m-auto h-(--control-md) w-max border-(color:--border-strong) bg-[oklch(0.145_0.004_115/0.94)]",
        className,
      )}
      aria-label={t("content.reviewLabel", { name })}
      onClick={() => onReveal(id)}
    >
      {t("content.review")}
    </Button>
  );
}

// Top-left over the thumb; clicks pass through to the tile.
function StatusPill({ status, className }: { status: Status; className?: string }) {
  if (!status) return null;
  return (
    <Badge
      variant={status === "update" ? "update" : "ok"}
      className={cn("pointer-events-none absolute start-2.5 top-2.5 z-1 m-0 bg-[oklch(0.145_0.004_115/0.9)]", className)}
    >
      {status === "update" ? t("library.badgeUpdate") : t("browse.installed")}
    </Badge>
  );
}

function Likes({ count }: { count: number }) {
  return (
    <span className="inline-flex items-center gap-1 tabular-nums" aria-label={t("browse.likes", { count: num(count) })}>
      <svg className="size-3.5 flex-none text-(color:--subtle-foreground)" viewBox="0 0 20 20" aria-hidden="true">
        <path d="M10 17 3 10.2A4 4 0 0 1 10 5a4 4 0 0 1 7 5.2Z" fill="currentColor" />
      </svg>
      {num(count)}
    </span>
  );
}

// Pending = skeleton, failed = nothing.
function DownloadCount({ dl }: { dl: number | null | undefined }) {
  if (dl === null) return null;
  return dl === undefined ? (
    <span className="sk-stat" role="img" aria-label={t("browse.downloadsLoading")} />
  ) : (
    <span>{t("browse.downloads", { count: num(dl) })}</span>
  );
}

function ByLine({ tile, dl, className }: { tile: Tile; dl: number | null | undefined; className?: string }) {
  return (
    <p className={cn("flex flex-wrap items-center gap-(--space-3) text-(length:--text-xs) text-muted-foreground", className)}>
      <span>{t("browse.bySubmitter", { name: tile.submitter || "-" })}</span>
      <DownloadCount dl={dl} />
      <Likes count={tile.likes} />
    </p>
  );
}

const ModCard = memo(function ModCard({
  mod,
  status,
  blurred,
  dl,
  onReveal,
  onOpen,
}: Omit<TileProps, "tile"> & { mod: ModSummary }) {
  return (
    <article className={cn(browseTile.card, thumbFx(blurred))}>
      <div className={browseTile.thumbWrap}>
        <Thumb src={mod.thumb_url} alt={mod.name} />
        {blurred && <ReviewButton id={mod.id} name={mod.name} onReveal={onReveal} />}
      </div>
      <StatusPill status={status} />
      <h3 className="mx-2">
        <button type="button" className={openBtn} onClick={() => onOpen(mod.id)}>
          <span className={cn(titleText, "line-clamp-2")}>{mod.name}</span>
        </button>
      </h3>
      <p className="mx-2 truncate text-(length:--text-xs) text-(color:--subtle-foreground)">
        {t("browse.bySubmitter", { name: mod.submitter_name || "-" })}
      </p>
      <p className="mx-2 flex gap-3.5 text-(length:--text-xs) text-muted-foreground tabular-nums">
        <DownloadCount dl={dl} />
        <span>{t("browse.likes", { count: num(mod.like_count) })}</span>
      </p>
    </article>
  );
});

const Hero = memo(function Hero({
  tile,
  desc,
  art,
  blurred,
  dl,
  status,
  onReveal,
  onOpen,
}: TileProps & { desc: string | undefined; art: string | undefined }) {
  return (
    <article className={cn(browseTile.hero, thumbFx(blurred))}>
      {/* Blurred heroes decode the small thumb: nobody sees the detail under the blur. */}
      <Thumb
        src={blurred ? tile.thumb ?? tile.image : art ?? tile.image ?? tile.thumb}
        alt={tile.name}
        className="h-full [--thumb-ratio:auto]"
      />
      {blurred && (
        <ReviewButton
          id={tile.id}
          name={tile.name}
          className="m-[var(--space-4)_var(--space-4)_auto_auto]"
          onReveal={onReveal}
        />
      )}
      <StatusPill status={status} className="start-(--space-4) top-(--space-4)" />
      <div className="z-1 grid gap-1 self-end bg-[linear-gradient(transparent,oklch(0.115_0.003_115/0.92)_72%)] px-(--space-4) pt-10 pb-(--space-3)">
        <h3>
          <button type="button" className={openBtn} onClick={() => onOpen(tile.id)}>
            <span
              className={cn(titleText, "line-clamp-2 text-(length:--text-lg) leading-[1.25] group-hover:text-primary")}
            >
              {tile.name}
            </span>
          </button>
        </h3>
        <ByLine tile={tile} dl={dl} />
        {desc && <p className="line-clamp-2 text-(length:--text-xs) text-muted-foreground">{desc}</p>}
      </div>
    </article>
  );
});

const MiniCard = memo(function MiniCard({ tile, blurred, dl, status, onReveal, onOpen }: TileProps) {
  return (
    <article className={cn(browseTile.miniCard, thumbFx(blurred))}>
      <div className={browseTile.thumbWrap}>
        <Thumb src={blurred ? tile.thumb ?? tile.image : tile.image ?? tile.thumb} alt={tile.name} />
        {blurred && <ReviewButton id={tile.id} name={tile.name} onReveal={onReveal} />}
      </div>
      <StatusPill status={status} />
      <h3 className="mx-1.5">
        <button type="button" className={cn(openBtn, "min-h-auto")} onClick={() => onOpen(tile.id)}>
          <span className={cn(titleText, "block truncate group-hover:text-primary")}>{tile.name}</span>
        </button>
      </h3>
      <ByLine tile={tile} dl={dl} className="mx-1.5" />
    </article>
  );
});

function Home({
  scrollRef,
  filter,
  downloads,
  statusOf,
  onOpen,
  onBrowseAll,
}: {
  scrollRef: RefObject<HTMLDivElement | null>;
  filter: Filter;
  downloads: Downloads;
  statusOf: StatusOf;
  onOpen: (id: number) => void;
  onBrowseAll: () => void;
}) {
  const [trending, setTrending] = useState<Tile[] | null>(null);
  const [trendError, setTrendError] = useState<string | null>(null);
  const [trendTry, setTrendTry] = useState(0);
  const [descs, setDescs] = useState<Record<number, string>>({});
  // Original-size art from the profile: the 800px TopSubs image is soft on a hero this wide.
  const [heroArt, setHeroArt] = useState<Record<number, string>>({});
  const [clicks, setClicks] = useState(0);
  const [homeShape] = useState(loadBrowseHomeShape);
  // Featured pages already pulled into the trending pool.
  const [feat, setFeat] = useState({ page: 0, done: false });
  const featBusyRef = useRef(false);

  useEffect(() => {
    let cancelled = false;
    setTrendError(null);
    setFeat({ page: 0, done: false });
    void (async () => {
      try {
        const subs = await gbTrending();
        // TopSubs repeats mods across periods: "week" first, then the others in API order.
        const ordered = [...subs.filter((s) => s.period === "week"), ...subs.filter((s) => s.period !== "week")];
        const seen = new Set<number>();
        const tiles: Tile[] = [];
        for (const s of ordered) {
          if (seen.has(s.id)) continue;
          seen.add(s.id);
          tiles.push({
            id: s.id,
            name: s.name,
            submitter: s.submitter,
            likes: s.like_count,
            image: s.image_url,
            thumb: s.thumb_url,
            visibility: s.visibility,
          });
        }
        // TopSubs alone rarely fills 2 heroes + 10 cards (SPEC 6): top up with featured mods.
        if (tiles.length < 12) {
          const featured = await gbListFeatured(1, 20).catch(() => null);
          for (const m of featured?.records ?? []) {
            if (seen.has(m.id)) continue;
            seen.add(m.id);
            tiles.push(summaryTile(m));
          }
          if (!cancelled) setFeat({ page: 1, done: !featured || featured.is_completed || featured.records.length === 0 });
        }
        if (!cancelled) setTrending(tiles);
      } catch (err) {
        if (!cancelled) setTrendError(formatError(err));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [trendTry]);

  // Tiles carry no has_content_ratings: any non-show tile asks for its ratings.
  useEffect(
    () => filter.want((trending ?? []).filter((x) => x.visibility !== "show").map((x) => x.id)),
    [trending, filter.want],
  );
  const visible = (trending ?? []).filter((x) => !isHidden(filter, x.id, x.visibility));
  const heroes = visible.slice(0, 2);
  const rail = visible.slice(2, 12);
  const heroKey = heroes.map((h) => h.id).join(",");
  const filtering = filter.mode === "hide" || filter.mode === "only";
  const trendPending = filtering && (trending ?? []).some((x) => filter.waiting(x.id));

  // Hide can leave fewer than 12 visible tiles: keep pulling featured pages (max 5) until 12 show.
  useEffect(() => {
    if (!trending || visible.length >= 12 || feat.done || feat.page >= 5 || featBusyRef.current) return;
    // Pending ratings count as hidden; read live because the ids above go in flight in this same commit.
    if (filtering && trending.some((x) => filter.waiting(x.id))) return;
    featBusyRef.current = true;
    const page = feat.page + 1;
    void gbListFeatured(page, 20)
      .catch(() => null)
      .then((res) => {
        featBusyRef.current = false;
        setTrending((prev) => {
          if (!prev || !res) return prev;
          const seen = new Set(prev.map((x) => x.id));
          const fresh = res.records.filter((m) => !seen.has(m.id)).map(summaryTile);
          return fresh.length ? [...prev, ...fresh] : prev;
        });
        setFeat({ page, done: !res || res.is_completed || res.records.length === 0 });
      });
  }, [trending, visible.length, trendPending, feat, filtering, filter.waiting]);

  // Descriptions only come from the profile; fetch just the two heroes. Failure leaves them off.
  const askedRef = useRef(new Set<number>());
  useEffect(() => {
    for (const id of heroKey ? heroKey.split(",").map(Number) : []) {
      if (askedRef.current.has(id)) continue;
      askedRef.current.add(id);
      void gbProfile(id)
        .then((p) => {
          setDescs((prev) => ({ ...prev, [id]: sanitizeHtmlToText(p.description).replace(/\s+/g, " ").trim() }));
          const art = p.image_urls[0]?.file;
          if (art) setHeroArt((prev) => ({ ...prev, [id]: art }));
        })
        .catch(() => setDescs((prev) => ({ ...prev, [id]: "" })));
    }
  }, [heroKey]);

  const fetchLiked = useCallback(
    (page: number, perPage: number) => gbList(null, page, "MostLiked", null, perPage),
    [],
  );
  const { feed, loadNext, perPage } = useFeed("home", fetchLiked, () => batchSize(scrollRef.current), filter);
  const liked = feed.items.filter((m) => !isHidden(filter, m.id, m.visibility));
  // Trending tiles (TopSubs carry no count) follow the feed's rule; waiting on feed.loading lets both share one request.
  const shownKey = [...heroes, ...rail]
    .filter((x) => !(filtering && filter.waiting(x.id)))
    .map((x) => x.id)
    .join(",");
  useEffect(() => {
    if (!feed.loading && shownKey) filter.wantDownloads(shownKey.split(",").map(Number));
  }, [shownKey, feed.loading, filter.wantDownloads]);

  useEffect(() => {
    if (trending && visible.length > 0) {
      saveBrowseHomeShape({ heroes: heroes.length, rail: Math.min(8, rail.length) });
    }
  }, [trending, visible.length, heroes.length, rail.length]);

  useEffect(() => {
    if (!feed.loading && liked.length > 0) {
      saveBrowseHomeShape({ liked: liked.length });
    }
  }, [feed.loading, liked.length]);

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-(--space-6) px-(--space-5) pt-(--space-5) pb-12">
      <section
        className="@container grid grid-cols-[minmax(0,1fr)] gap-(--space-4) rounded-lg border border-border bg-card p-(--space-4) shadow-(--edge)"
        aria-labelledby="h-trending"
      >
        <div className={homeHead}>
          <h2 id="h-trending" className={headingClass}>
            {t("browse.trending")}
          </h2>
          <button type="button" className={cn(linkBtn, "ms-auto")} onClick={onBrowseAll}>
            {t("browse.viewAll")}
          </button>
        </div>
        {trendError ? (
          <LoadError onRetry={() => setTrendTry((n) => n + 1)} />
        ) : !trending ? (
          <BrowseTrendingSkeleton shape={homeShape} />
        ) : (
          <>
            <div className={browseTile.heroes}>
              {heroes.map((h) => (
                <Hero
                  key={h.id}
                  tile={h}
                  desc={descs[h.id]}
                  art={heroArt[h.id]}
                  blurred={isBlurred(filter, h.id, h.visibility)}
                  dl={downloads.get(h.id)}
                  status={statusOf(h.id)}
                  onReveal={filter.reveal}
                  onOpen={onOpen}
                />
              ))}
            </div>
            {rail.length > 0 && <Rail tiles={rail} filter={filter} downloads={downloads} statusOf={statusOf} onOpen={onOpen} />}
            {filter.mode === "only" && visible.length === 0 && !trendPending && (feat.done || feat.page >= 5) && (
              <p className={emptyCopy}>{t("browse.emptyNsfw")}</p>
            )}
          </>
        )}
      </section>

      <section aria-labelledby="h-liked">
        <div className={cn(homeHead, "mb-(--space-3)")}>
          <h2 id="h-liked" className={headingClass}>
            {t("browse.mostLiked")}
          </h2>
        </div>
        <div className={gridClass} aria-busy={feed.loading}>
          {liked.map((m) => (
            <ModCard
              key={m.id}
              mod={m}
              status={statusOf(m.id)}
              blurred={isBlurred(filter, m.id, m.visibility)}
              dl={downloads.get(m.id)}
              onReveal={filter.reveal}
              onOpen={onOpen}
            />
          ))}
          {feed.loading && (
            <BrowseGridSkeleton count={feed.items.length === 0 ? homeShape.liked : perPage} />
          )}
        </div>
        {feed.error && <LoadError onRetry={loadNext} />}
        <div className="flex justify-center pt-(--space-4)">
          {clicks < MAX_LOAD_MORE && !feed.done ? (
            <Button
              aria-disabled={feed.loading ? "true" : undefined}
              onClick={() => {
                if (feed.loading) return;
                setClicks((n) => n + 1);
                loadNext();
              }}
            >
              {t("browse.loadMore")}
            </Button>
          ) : (
            <button type="button" className={linkBtn} onClick={onBrowseAll}>
              {t("browse.browseAll")}
            </button>
          )}
        </div>
      </section>
    </div>
  );
}

// Native scroll-snap rail; JS only drives arrows, keys and page dots. One step = one page of visible cards.
function Rail({
  tiles,
  filter,
  downloads,
  statusOf,
  onOpen,
}: {
  tiles: Tile[];
  filter: Filter;
  downloads: Downloads;
  statusOf: StatusOf;
  onOpen: (id: number) => void;
}) {
  const trackRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ index: 0, pages: 1, atEnd: false });

  const metrics = useCallback(() => {
    const el = trackRef.current;
    if (!el) return null;
    const kids = el.children as HTMLCollectionOf<HTMLElement>;
    const step = kids.length > 1 ? kids[1].offsetLeft - kids[0].offsetLeft : el.clientWidth;
    const perView = Math.max(1, Math.round(el.clientWidth / (step || 1)));
    const pages = Math.max(1, Math.ceil(kids.length / perView));
    const atEnd = el.scrollLeft >= el.scrollWidth - el.clientWidth - 2;
    return { el, step, perView, pages, atEnd };
  }, []);

  const sync = useCallback(() => {
    const m = metrics();
    if (!m) return;
    const index = m.atEnd ? m.pages - 1 : Math.round(m.el.scrollLeft / (m.step * m.perView));
    setPos({ index, pages: m.pages, atEnd: m.atEnd });
  }, [metrics]);

  useEffect(() => {
    const el = trackRef.current;
    if (!el) return;
    const ro = new ResizeObserver(sync);
    ro.observe(el);
    return () => ro.disconnect();
  }, [sync, tiles.length]);

  const go = (i: number) => {
    const m = metrics();
    if (!m) return;
    const page = Math.max(0, Math.min(i, m.pages - 1));
    m.el.scrollTo({ left: page * m.step * m.perView });
  };

  return (
    <>
      <div className="relative">
        <div
          ref={trackRef}
          className={browseTile.rail}
          role="region"
          tabIndex={0}
          aria-label={t("browse.railLabel")}
          onScroll={sync}
          onKeyDown={(e) => {
            const d = e.key === "ArrowLeft" ? -1 : e.key === "ArrowRight" ? 1 : 0;
            if (!d) return;
            e.preventDefault();
            go(pos.index + d);
          }}
        >
          {tiles.map((x) => (
            <MiniCard
              key={x.id}
              tile={x}
              blurred={isBlurred(filter, x.id, x.visibility)}
              dl={downloads.get(x.id)}
              status={statusOf(x.id)}
              onReveal={filter.reveal}
              onOpen={onOpen}
            />
          ))}
        </div>
        <Button
          variant="outline"
          className="absolute top-1/2 z-2 min-h-9 w-9 -translate-y-1/2 rounded-full border-(color:--border-strong) bg-[oklch(0.145_0.004_115/0.72)] p-0 backdrop-blur-[8px] aria-disabled:opacity-25 start-(--space-2)"
          aria-label={t("browse.railPrev")}
          aria-disabled={pos.index <= 0 ? "true" : undefined}
          onClick={() => go(pos.index - 1)}
        >
          <svg className="size-4 flex-none" viewBox="0 0 20 20" aria-hidden="true">
            <path d="m12.5 4-6 6 6 6" fill="none" stroke="currentColor" strokeWidth="2" />
          </svg>
        </Button>
        <Button
          variant="outline"
          className="absolute top-1/2 z-2 min-h-9 w-9 -translate-y-1/2 rounded-full border-(color:--border-strong) bg-[oklch(0.145_0.004_115/0.72)] p-0 backdrop-blur-[8px] aria-disabled:opacity-25 end-(--space-2)"
          aria-label={t("browse.railNext")}
          aria-disabled={pos.atEnd ? "true" : undefined}
          onClick={() => go(pos.index + 1)}
        >
          <svg className="size-4 flex-none" viewBox="0 0 20 20" aria-hidden="true">
            <path d="m7.5 4 6 6-6 6" fill="none" stroke="currentColor" strokeWidth="2" />
          </svg>
        </Button>
      </div>
      {pos.pages > 1 && (
        <div className="flex justify-center gap-1">
          {Array.from({ length: pos.pages }, (_, p) => (
            <button
              key={p}
              type="button"
              className="grid size-(--control-sm) place-items-center before:size-1.5 before:rounded-full before:bg-[oklch(1_0_0/0.2)] before:content-[''] before:[transition:background-color_var(--dur)_var(--ease),width_var(--dur-slow)_var(--ease)] hover:before:bg-[oklch(1_0_0/0.45)] aria-[current=true]:before:w-5 aria-[current=true]:before:bg-foreground"
              aria-label={t("browse.pageLabel", { page: p + 1 })}
              aria-current={p === pos.index ? "true" : undefined}
              onClick={() => go(p)}
            />
          ))}
        </div>
      )}
    </>
  );
}

function LoadError({ onRetry }: { onRetry: () => void }) {
  return (
    <div className={emptyState} role="alert">
      <p className={emptyCopy}>{t("browse.loadError")}</p>
      <Button variant="outline" onClick={onRetry}>
        {t("browse.retry")}
      </Button>
    </div>
  );
}

function Listing({
  scrollRef,
  title,
  categoryId,
  sort,
  search,
  searchDraft,
  filter,
  downloads,
  statusOf,
  onOpen,
  onSort,
  onSearchDraft,
  onSearchSubmit,
  onClearSearch,
  onShowAll,
}: {
  scrollRef: RefObject<HTMLDivElement | null>;
  title: string;
  categoryId: number | null;
  sort: SortOption;
  search: string;
  searchDraft: string;
  filter: Filter;
  downloads: Downloads;
  statusOf: StatusOf;
  onOpen: (id: number) => void;
  onSort: (s: SortOption) => void;
  onSearchDraft: (s: string) => void;
  onSearchSubmit: () => void;
  onClearSearch: () => void;
  onShowAll: () => void;
}) {
  const fetchPage = useCallback(
    (page: number, perPage: number) => gbList(categoryId, page, sort, search || null, perPage),
    [categoryId, sort, search],
  );
  const { feed, loadNext, perPage } = useFeed(
    `${categoryId}|${sort}|${search}`,
    fetchPage,
    () => batchSize(scrollRef.current),
    filter,
  );
  const visible = feed.items.filter((m) => !isHidden(filter, m.id, m.visibility));
  // Hide: no "empty" while the ratings that could reveal mods are still loading.
  const filtering = filter.mode === "hide" || filter.mode === "only";
  const waiting = filtering && feed.items.some((m) => filter.waiting(m.id));

  // Skeletons on a fresh list match the last persisted card count, so a reload does not jump.
  const lastCountRef = useRef(loadBrowseListShape().count);
  useEffect(() => {
    if (visible.length > 0) {
      const clamped = Math.min(36, Math.max(4, visible.length));
      lastCountRef.current = clamped;
      saveBrowseListShape(clamped);
    }
  }, [visible.length]);
  const skeletons = feed.items.length === 0 ? lastCountRef.current : perPage;

  const sentinelRef = useRef<HTMLDivElement>(null);
  const { loading, done, error } = feed;
  // Re-created after every load so a sentinel still in view keeps loading.
  useEffect(() => {
    const el = sentinelRef.current;
    // Read live: the ids of a page that just landed go in flight in an effect after this render.
    const pending = filtering && feed.items.some((m) => filter.waiting(m.id));
    if (!el || loading || done || error || pending) return;
    const io = new IntersectionObserver((entries) => entries[0].isIntersecting && loadNext(), {
      root: scrollRef.current,
      rootMargin: "0px 0px 600px 0px",
    });
    io.observe(el);
    return () => io.disconnect();
  }, [loading, done, error, filter, filtering, loadNext, scrollRef, feed.items]);

  const empty = done && !error && !waiting && visible.length === 0;

  return (
    <div>
      <div className="sticky top-0 z-3 flex flex-wrap items-center gap-(--space-3) border-b border-border bg-background px-(--space-4) py-(--space-3)">
        <h2 className={headingClass}>{title}</h2>
        <span className="text-(length:--text-sm) text-(color:--subtle-foreground) tabular-nums">
          {t("browse.showing", { count: num(visible.length) })}
        </span>
        <form
          className="ms-auto max-w-[26rem] flex-[1_1_16rem]"
          role="search"
          onSubmit={(e) => {
            e.preventDefault();
            onSearchSubmit();
          }}
        >
          <Input
            type="search"
            value={searchDraft}
            onChange={(e) => onSearchDraft(e.target.value)}
            placeholder={t("browse.searchPlaceholder")}
            aria-label={t("browse.searchPlaceholder")}
          />
        </form>
        <Select
          value={sort}
          onChange={(e) => onSort(e.target.value as SortOption)}
          aria-label={t("browse.sortLabel")}
        >
          <option value="Recent">{t("browse.sortRecent")}</option>
          <option value="Popular">{t("browse.sortPopular")}</option>
          <option value="Updated">{t("browse.sortUpdated")}</option>
          <option value="MostLiked">{t("browse.mostLiked")}</option>
        </Select>
      </div>

      {empty ? (
        <div className={emptyState}>
          {search ? (
            <>
              <p className={emptyCopy}>{t("browse.emptySearch", { term: search })}</p>
              <Button variant="outline" onClick={onClearSearch}>
                {t("browse.clearSearch")}
              </Button>
            </>
          ) : filter.mode === "only" ? (
            <>
              <p className={emptyCopy}>{t("browse.emptyNsfw")}</p>
              <Button variant="outline" onClick={onShowAll}>
                {t("browse.showAll")}
              </Button>
            </>
          ) : (
            <>
              <p className={emptyCopy}>{t("browse.emptyCategory")}</p>
              <Button variant="outline" onClick={onShowAll}>
                {t("browse.showAll")}
              </Button>
            </>
          )}
        </div>
      ) : (
        <div className={cn(gridClass, "p-(--space-4)")} aria-busy={loading}>
          {visible.map((m) => (
            <ModCard
              key={m.id}
              mod={m}
              status={statusOf(m.id)}
              blurred={isBlurred(filter, m.id, m.visibility)}
              dl={downloads.get(m.id)}
              onReveal={filter.reveal}
              onOpen={onOpen}
            />
          ))}
          {loading && <BrowseGridSkeleton count={skeletons} />}
        </div>
      )}
      {error && <LoadError onRetry={loadNext} />}
      <div className="h-[0.0625rem]" ref={sentinelRef} />
      {done && !empty && (
        <p className="px-(--space-4) pt-(--space-5) pb-(--space-6) text-center text-(length:--text-sm) text-(color:--subtle-foreground)">
          {t("browse.noMore")}
        </p>
      )}
    </div>
  );
}
