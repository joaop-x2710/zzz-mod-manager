import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { convertFileSrc } from "@tauri-apps/api/core";
import { animate, motion, useReducedMotion } from "framer-motion";
import { t } from "../i18n";
import { KNOWN_ZZZ_CHARACTERS } from "../api/tauri";
import { findZzzCharacterArt, type ZzzCharacterArt } from "../data/zzzCharacters";
import type { Category, LibraryModDto } from "../types/ipc";
import { Badge } from "./ui/badge";
import { cn } from "../lib/utils";

export const UNSORTED_CHAR = "Unsorted";

const thumbClass =
  "grid size-7 flex-none place-items-center overflow-hidden rounded-sm border border-border";
const accentBarClass =
  "pointer-events-none absolute inset-x-0 top-0 z-3 h-[2px] origin-left bg-[color:var(--card-accent,var(--primary))] [transform:scaleX(0)] [transition:transform_var(--dur)_var(--ease)] group-hover:[transform:scaleX(1)] group-focus-visible:[transform:scaleX(1)]";
const cardMetaClass = "font-mono text-(length:--text-xs) tracking-[0] text-muted-foreground tabular-nums";
const statClass =
  "relative grid min-h-[6.25rem] content-between gap-1 overflow-hidden rounded-(--radius) border bg-card p-(--space-4) text-start shadow-[var(--edge)] [transition:border-color_var(--dur)_var(--ease),background-color_var(--dur)_var(--ease),translate_var(--dur)_var(--ease),scale_var(--dur-fast)_ease-out] before:absolute before:inset-x-0 before:top-0 before:h-[2px] before:bg-[color:var(--stat-accent,var(--border-strong))] before:opacity-45 before:[transition:opacity_var(--dur)_var(--ease)] enabled:hover:border-[color:var(--stat-accent,var(--border-strong))] enabled:hover:bg-popover motion-safe:enabled:hover:-translate-y-px enabled:hover:before:opacity-100 enabled:active:scale-[0.985] disabled:cursor-default disabled:opacity-55";
const STAT_TONE = {
  neutral: "border-border",
  primary: "border-[oklch(0.951_0.21_116.3/0.24)] [--stat-accent:var(--primary)]",
  info: "border-[oklch(0.8_0.11_215/0.28)] [--stat-accent:var(--info)]",
  warn: "border-[oklch(0.78_0.15_65/0.3)] [--stat-accent:var(--warning)]",
};
const statLabelClass = "text-(length:--text-xs) font-medium text-muted-foreground";
const statSubClass = "text-(length:--text-xs) text-(color:--subtle-foreground)";
const sectionHeadClass = "flex items-center gap-(--space-2)";
const sectionTitleClass = "tactical-heading text-(length:--text-lg) text-foreground";

const NON_CHARACTER_CATEGORIES = new Set([
  "unsorted",
  "bangboo",
  "ui",
  "audio",
  "npc",
  "npcs",
  "weapons",
  "w-engines",
  "other",
  "general",
  "misc",
  "miscellaneous",
  "effects",
  "maps",
  "props",
  "shaders",
  "shader",
  "skins",
]);

export function normalizeCharKey(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]/g, "");
}

const KNOWN_CHAR_SET = new Set(
  KNOWN_ZZZ_CHARACTERS.filter((n) => !NON_CHARACTER_CATEGORIES.has(n.toLowerCase())).map(
    normalizeCharKey,
  ),
);

export function getInitials(name: string): string {
  const words = name
    .replace(/[^a-zA-Z0-9\s]/g, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (words.length === 0) return "?";
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return (words[0][0] + words[words.length - 1][0]).toUpperCase();
}

export function matchCategory(
  charName: string,
  charMods: LibraryModDto[],
  categories: Category[],
): Category | undefined {
  for (const mod of charMods) {
    if (mod.character_id != null) {
      const byId = categories.find((c) => c.id === mod.character_id);
      if (byId) return byId;
    }
  }
  const key = normalizeCharKey(charName);
  if (!key) return undefined;
  return categories.find((c) => normalizeCharKey(c.name) === key);
}

export function firstModPreviewSrc(charMods: LibraryModDto[]): string | null {
  const activeWithPreview = charMods.find((m) => m.enabled && m.preview_path);
  const pick = activeWithPreview ?? charMods.find((m) => m.preview_path);
  return pick?.preview_path ? convertFileSrc(pick.preview_path) : null;
}

export function CharacterAvatar({
  name,
  sources,
}: {
  name: string;
  sources: string[];
}) {
  return <AvatarChain key={sources.join("|")} name={name} sources={sources} />;
}

function AvatarChain({ name, sources }: { name: string; sources: string[] }) {
  const [idx, setIdx] = useState(0);
  const src = sources[idx];

  if (!src) {
    return (
      <span
        className={cn(
          thumbClass,
          "bg-[oklch(1_0_0/0.04)] font-mono text-[0.6875rem] font-medium tracking-[0.02em] text-muted-foreground",
        )}
        aria-hidden="true"
      >
        {getInitials(name)}
      </span>
    );
  }

  return (
    <span className={cn(thumbClass, "bg-muted")} aria-hidden="true">
      <img
        className="size-full object-cover object-top"
        src={src}
        alt=""
        loading="lazy"
        decoding="async"
        onError={() => setIdx((i) => i + 1)}
      />
    </span>
  );
}

export function UnsortedIcon() {
  return (
    <svg className="icon" viewBox="0 0 20 20" aria-hidden="true">
      <path
        d="M3 6.5h4.5l1.5 2H17v7.5H3Z"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinejoin="miter"
      />
      <path d="M3 6.5V4.5h4.8l1.2 2" fill="none" stroke="currentColor" strokeWidth="1.6" />
    </svg>
  );
}

export function AllGridIcon() {
  return (
    <svg className="icon" viewBox="0 0 20 20" aria-hidden="true">
      <rect x="3" y="3" width="6" height="6" rx="1" fill="none" stroke="currentColor" strokeWidth="1.6" />
      <rect x="11" y="3" width="6" height="6" rx="1" fill="none" stroke="currentColor" strokeWidth="1.6" />
      <rect x="3" y="11" width="6" height="6" rx="1" fill="none" stroke="currentColor" strokeWidth="1.6" />
      <rect x="11" y="11" width="6" height="6" rx="1" fill="none" stroke="currentColor" strokeWidth="1.6" />
    </svg>
  );
}

function AnimatedCount({ value }: { value: number }) {
  const reduce = useReducedMotion();
  const [display, setDisplay] = useState(reduce ? value : 0);
  const prevRef = useRef(reduce ? value : 0);

  useEffect(() => {
    if (reduce) {
      prevRef.current = value;
      setDisplay(value);
      return;
    }
    const from = prevRef.current;
    const controls = animate(from, value, {
      duration: 0.42,
      ease: [0.16, 1, 0.3, 1],
      onUpdate: (latest) => {
        prevRef.current = latest;
        setDisplay(Math.round(latest));
      },
      onComplete: () => {
        prevRef.current = value;
        setDisplay(value);
      },
    });
    return () => controls.stop();
  }, [value, reduce]);

  return (
    <span className="font-mono text-[1.75rem] font-semibold leading-[1.1] tracking-[-0.02em] text-[color:var(--stat-accent,var(--foreground))] tabular-nums">
      {display}
    </span>
  );
}

interface TcgArtSource {
  src: string;
  mode: "select" | "portrait" | "tall-portrait" | "cover";
}

const tcgImgBase =
  "size-full object-cover object-top [transition:transform_320ms_var(--ease)]";
const TCG_IMG_MODE: Record<TcgArtSource["mode"], string> = {
  // EnkaNetwork IconRoleSelect: already centered waist-up
  select: "object-[center_12%] group-hover:[transform:scale(1.04)]",
  // Fallback Enka IconRole sprites: gentle crop without clipping side poses
  portrait:
    "object-[center_10%] origin-[50%_14%] [transform:scale(1.24)] group-hover:[transform:scale(1.3)]",
  // Centered fullbody renders (Belle/Wise): crop waist-up to match IconRoleSelect framing
  "tall-portrait":
    "object-[center_4%] origin-[50%_6%] [transform:scale(1.72)] group-hover:[transform:scale(1.8)]",
  cover: "group-hover:[transform:scale(1.04)]",
};

function TcgArtImage({
  sources,
  initials,
}: {
  sources: TcgArtSource[];
  initials: string;
}) {
  return <TcgArtChain key={sources.map((s) => s.src).join("|")} sources={sources} initials={initials} />;
}

function TcgArtChain({
  sources,
  initials,
}: {
  sources: TcgArtSource[];
  initials: string;
}) {
  const [idx, setIdx] = useState(0);
  const item = sources[idx];

  if (!item) {
    return (
      <div
        className="grid size-full place-items-center font-mono text-[2rem] font-semibold tracking-[0.06em] text-(color:--subtle-foreground) [background:radial-gradient(circle_at_50%_30%,oklch(1_0_0/0.05),transparent_68%),repeating-linear-gradient(-45deg,oklch(1_0_0/0.015)_0_1px,transparent_1px_12px),var(--card)]"
        aria-hidden="true"
      >
        <span>{initials}</span>
      </div>
    );
  }

  return (
    <img
      className={cn(tcgImgBase, TCG_IMG_MODE[item.mode])}
      src={item.src}
      alt=""
      loading="lazy"
      decoding="async"
      onError={() => setIdx((i) => i + 1)}
    />
  );
}

interface GroupSummary {
  name: string;
  total: number;
  active: number;
  hasUpdate: boolean;
  art: ZzzCharacterArt | null;
  category: Category | undefined;
  previewSrc: string | null;
}

export interface LibraryDashboardProps {
  mods: LibraryModDto[];
  categories: Category[];
  overlapCount: number;
  modsDirExists: boolean;
  checkingUpdates: boolean;
  onSelectCharacter: (charName: string) => void;
  onFilterActive: () => void;
  onFilterAll: () => void;
  onFilterUpdates: () => void;
  onCheckUpdates: () => void;
  onOpenOverlaps: () => void;
}

export function LibraryDashboard({
  mods,
  categories,
  overlapCount,
  modsDirExists,
  checkingUpdates,
  onSelectCharacter,
  onFilterActive,
  onFilterAll,
  onFilterUpdates,
  onCheckUpdates,
  onOpenOverlaps,
}: LibraryDashboardProps) {
  const reduce = useReducedMotion();

  const { activeCount, updateCount, characterCards, categoryCards } = useMemo(() => {
    let activeTotal = 0;
    let updateTotal = 0;
    const byGroup = new Map<string, LibraryModDto[]>();

    for (const mod of mods) {
      if (mod.enabled) activeTotal += 1;
      if (mod.has_update) updateTotal += 1;
      const key =
        !mod.character || mod.character.toLowerCase() === UNSORTED_CHAR.toLowerCase()
          ? UNSORTED_CHAR
          : mod.character;
      const list = byGroup.get(key);
      if (list) list.push(mod);
      else byGroup.set(key, [mod]);
    }

    const chars: GroupSummary[] = [];
    const cats: GroupSummary[] = [];

    for (const [name, groupMods] of byGroup.entries()) {
      const art = findZzzCharacterArt(name);
      const category = matchCategory(name, groupMods, categories);
      const previewSrc = firstModPreviewSrc(groupMods);
      const active = groupMods.reduce((sum, m) => sum + (m.enabled ? 1 : 0), 0);
      const hasUpdate = groupMods.some((m) => m.has_update);
      const isKnownNonChar = NON_CHARACTER_CATEGORIES.has(name.toLowerCase());
      const isCharacter =
        !isKnownNonChar &&
        (art !== null || KNOWN_CHAR_SET.has(normalizeCharKey(name)) || category !== undefined);

      const summary: GroupSummary = {
        name,
        total: groupMods.length,
        active,
        hasUpdate,
        art,
        category,
        previewSrc,
      };
      if (isCharacter) chars.push(summary);
      else cats.push(summary);
    }

    const sortGroups = (a: GroupSummary, b: GroupSummary) =>
      b.active - a.active || a.name.localeCompare(b.name);
    chars.sort(sortGroups);
    cats.sort((a, b) => {
      if (a.name === UNSORTED_CHAR && b.name !== UNSORTED_CHAR) return 1;
      if (b.name === UNSORTED_CHAR && a.name !== UNSORTED_CHAR) return -1;
      return sortGroups(a, b);
    });

    return {
      activeCount: activeTotal,
      updateCount: updateTotal,
      characterCards: chars,
      categoryCards: cats,
    };
  }, [mods, categories]);

  const cardTransition = (index: number) =>
    reduce
      ? { duration: 0 }
      : { duration: 0.24, delay: Math.min(index * 0.03, 0.36), ease: [0.16, 1, 0.3, 1] as const };

  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <div className="grid gap-(--space-6) px-(--space-5) pt-(--space-5) pb-12">
        {/* Top stat cards */}
        <section
          className="grid grid-cols-[repeat(auto-fit,minmax(12.5rem,1fr))] gap-(--space-3)"
          aria-label={t("library.overviewHeader")}
        >
          <button
            type="button"
            className={cn(statClass, STAT_TONE[activeCount > 0 ? "primary" : "neutral"])}
            onClick={onFilterActive}
          >
            <span className={statLabelClass}>{t("dashboard.activeMods")}</span>
            <AnimatedCount value={activeCount} />
            <span className={cn(statSubClass, "tabular-nums")}>
              {t("dashboard.activeModsSub", { total: mods.length })}
            </span>
          </button>

          <button type="button" className={cn(statClass, STAT_TONE.neutral)} onClick={onFilterAll}>
            <span className={statLabelClass}>{t("dashboard.installedMods")}</span>
            <AnimatedCount value={mods.length} />
            <span className={cn(statSubClass, "tabular-nums")}>
              {characterCards.length === 1
                ? t("dashboard.installedCharsOne")
                : t("dashboard.installedChars", { count: characterCards.length })}
            </span>
          </button>

          <button
            type="button"
            className={cn(statClass, STAT_TONE[updateCount > 0 ? "info" : "neutral"])}
            disabled={updateCount === 0 && (checkingUpdates || !modsDirExists)}
            aria-disabled={
              updateCount === 0 && (checkingUpdates || !modsDirExists) ? "true" : undefined
            }
            onClick={updateCount > 0 ? onFilterUpdates : onCheckUpdates}
          >
            <span className={statLabelClass}>{t("dashboard.updatesAvailable")}</span>
            <AnimatedCount value={updateCount} />
            <span className={statSubClass}>
              {checkingUpdates
                ? t("dashboard.updatesChecking")
                : updateCount > 0
                  ? t("dashboard.updatesReview")
                  : t("dashboard.updatesCheck")}
            </span>
          </button>

          <button
            type="button"
            className={cn(statClass, STAT_TONE[overlapCount > 0 ? "warn" : "neutral"])}
            onClick={onOpenOverlaps}
          >
            <span className={statLabelClass}>{t("dashboard.overlaps")}</span>
            <AnimatedCount value={overlapCount} />
            <span className={statSubClass}>
              {overlapCount > 0 ? t("dashboard.overlapsReview") : t("dashboard.overlapsClear")}
            </span>
          </button>
        </section>

        {/* Character TCG grid */}
        {characterCards.length > 0 && (
          <section className="grid gap-(--space-3)" aria-labelledby="dash-chars-title">
            <div className={sectionHeadClass}>
              <h3 id="dash-chars-title" className={sectionTitleClass}>
                {t("dashboard.charactersHeading")}
              </h3>
              <span className="count-pill tabular">{characterCards.length}</span>
            </div>

            <div className="grid grid-cols-[repeat(auto-fill,minmax(11.5rem,1fr))] gap-(--space-4)">
              {characterCards.map((card, index) => {
                const artSources: TcgArtSource[] = [];
                if (card.art?.image) {
                  // EnkaNetwork IconRoleSelectXX.png is already framed waist-up and centered on the face.
                  if (card.art.image.includes("/ui/zzz/IconRole")) {
                    artSources.push({
                      src: card.art.image.replace("/ui/zzz/IconRole", "/ui/zzz/IconRoleSelect"),
                      mode: "select",
                    });
                    artSources.push({ src: card.art.image, mode: "portrait" });
                  } else {
                    // Fullbody wiki portraits (Belle/Wise): centered tall render, crop waist-up.
                    artSources.push({ src: card.art.image, mode: "tall-portrait" });
                  }
                }
                if (card.previewSrc) artSources.push({ src: card.previewSrc, mode: "cover" });
                const accentStyle = card.art?.accent
                  ? ({ "--card-accent": card.art.accent } as CSSProperties)
                  : undefined;

                return (
                  <motion.button
                    key={card.name}
                    type="button"
                    className="group relative isolate flex aspect-[3/4] w-full flex-col justify-between overflow-hidden rounded-(--radius) border border-border bg-card text-start [transition:border-color_var(--dur)_var(--ease),translate_var(--dur)_var(--ease),box-shadow_var(--dur)_var(--ease),scale_var(--dur-fast)_ease-out] hover:border-[color:var(--card-accent,var(--primary))] hover:shadow-[0_10px_24px_-12px_oklch(0_0_0/0.85)] focus-visible:border-[color:var(--card-accent,var(--primary))] focus-visible:shadow-[0_10px_24px_-12px_oklch(0_0_0/0.85)] motion-safe:hover:-translate-y-[2px] motion-safe:focus-visible:-translate-y-[2px] active:scale-[0.985]"
                    style={accentStyle}
                    initial={reduce ? false : { opacity: 0, y: 10 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={cardTransition(index)}
                    onClick={() => onSelectCharacter(card.name)}
                  >
                    <span className={accentBarClass} aria-hidden="true" />
                    <div className="absolute inset-0 z-0 overflow-hidden bg-background">
                      <TcgArtImage sources={artSources} initials={getInitials(card.name)} />
                    </div>
                    <div
                      className="pointer-events-none absolute inset-0 z-1 bg-[linear-gradient(to_top,oklch(0.095_0.003_115/0.96)_0%,oklch(0.095_0.003_115/0.72)_34%,oklch(0.095_0.003_115/0.14)_62%,transparent_100%)]"
                      aria-hidden="true"
                    />

                    {(card.hasUpdate || card.active > 0) && (
                      <div className="pointer-events-none relative z-2 flex items-start justify-between gap-(--space-2) p-2">
                        <span>
                          {card.hasUpdate && (
                            <Badge
                              variant="update"
                              className="bg-[oklch(0.142_0.004_115/0.8)] backdrop-blur-[8px]"
                            >
                              {t("library.badgeUpdate")}
                            </Badge>
                          )}
                        </span>
                        {card.active > 0 && (
                          <span className="inline-flex h-6 items-center gap-[0.3125rem] whitespace-nowrap rounded-sm border border-[oklch(1_0_0/0.14)] bg-[oklch(0.12_0.003_115/0.82)] px-2 font-mono text-[0.6875rem] font-medium text-foreground tabular-nums backdrop-blur-[8px]">
                            <span
                              className="size-1.5 rounded-full bg-[color:var(--card-accent,var(--primary))]"
                              aria-hidden="true"
                            />
                            {t("dashboard.activeBadge", { count: card.active })}
                          </span>
                        )}
                      </div>
                    )}

                    <div className="relative z-2 mt-auto grid min-w-0 gap-[0.1875rem] p-(--space-3)">
                      <span className="truncate text-(length:--text-md) font-semibold leading-[1.25] text-foreground">
                        {card.name}
                      </span>
                      <span className={cn(cardMetaClass, "truncate")}>
                        {card.total === 1
                          ? t("dashboard.cardStatsOne", { active: card.active })
                          : t("dashboard.cardStats", { active: card.active, total: card.total })}
                      </span>
                    </div>
                  </motion.button>
                );
              })}
            </div>
          </section>
        )}

        {/* Non-character categories (Unsorted, UI, Bangboo, etc.) */}
        {categoryCards.length > 0 && (
          <section className="grid gap-(--space-3)" aria-labelledby="dash-cats-title">
            <div className={sectionHeadClass}>
              <h3 id="dash-cats-title" className={sectionTitleClass}>
                {t("dashboard.categoriesHeading")}
              </h3>
              <span className="count-pill tabular">{categoryCards.length}</span>
            </div>

            <div className="grid grid-cols-[repeat(auto-fill,minmax(14rem,1fr))] gap-(--space-3)">
              {categoryCards.map((card, index) => {
                const iconSources = [card.category?.icon_url, card.previewSrc].filter(
                  (s): s is string => Boolean(s),
                );
                const label =
                  card.name === UNSORTED_CHAR ? t("library.unsortedLabel") : card.name;

                return (
                  <motion.button
                    key={card.name}
                    type="button"
                    className="group relative flex items-center gap-(--space-3) overflow-hidden rounded-(--radius) border border-border bg-card p-(--space-3) text-start [transition:border-color_var(--dur)_var(--ease),background-color_var(--dur)_var(--ease),translate_var(--dur)_var(--ease),scale_var(--dur-fast)_ease-out] hover:border-primary hover:bg-popover focus-visible:border-primary focus-visible:bg-popover motion-safe:hover:-translate-y-[2px] motion-safe:focus-visible:-translate-y-[2px] active:scale-[0.985]"
                    initial={reduce ? false : { opacity: 0, y: 10 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={cardTransition(index)}
                    onClick={() => onSelectCharacter(card.name)}
                  >
                    <span className={accentBarClass} aria-hidden="true" />
                    {card.name === UNSORTED_CHAR ? (
                      <span
                        className={cn(thumbClass, "bg-[oklch(1_0_0/0.03)] text-muted-foreground")}
                        aria-hidden="true"
                      >
                        <UnsortedIcon />
                      </span>
                    ) : (
                      <CharacterAvatar name={card.name} sources={iconSources} />
                    )}
                    <span className="grid min-w-0 flex-1 gap-0.5">
                      <span className="truncate text-(length:--text-md) font-semibold text-foreground">
                        {label}
                      </span>
                      <span className={cardMetaClass}>
                        {card.total === 1
                          ? t("dashboard.cardStatsOne", { active: card.active })
                          : t("dashboard.cardStats", { active: card.active, total: card.total })}
                      </span>
                    </span>
                    {card.hasUpdate && <Badge variant="update">{t("library.badgeUpdate")}</Badge>}
                  </motion.button>
                );
              })}
            </div>
          </section>
        )}
      </div>
    </div>
  );
}
