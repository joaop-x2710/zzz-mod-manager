import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { convertFileSrc } from "@tauri-apps/api/core";
import { animate, motion, useReducedMotion } from "framer-motion";
import { t } from "../i18n";
import { KNOWN_ZZZ_CHARACTERS } from "../api/tauri";
import { findZzzCharacterArt, type ZzzCharacterArt } from "../data/zzzCharacters";
import type { Category, LibraryModDto } from "../types/ipc";

export const UNSORTED_CHAR = "Unsorted";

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
      <span className="char-thumb char-monogram" aria-hidden="true">
        {getInitials(name)}
      </span>
    );
  }

  return (
    <span className="char-thumb" aria-hidden="true">
      <img
        className="char-thumb-img"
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

  return <span className="dash-stat-val tabular">{display}</span>;
}

interface TcgArtSource {
  src: string;
  mode: "select" | "portrait" | "tall-portrait" | "cover";
}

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
      <div className="tcg-monogram" aria-hidden="true">
        <span>{initials}</span>
      </div>
    );
  }

  const cls =
    item.mode === "select"
      ? "tcg-img is-select"
      : item.mode === "tall-portrait"
        ? "tcg-img is-tall-portrait"
        : item.mode === "portrait"
          ? "tcg-img is-portrait"
          : "tcg-img";

  return (
    <img
      className={cls}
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
    <div className="dash-scroll">
      <div className="dash-page">
        {/* Top stat cards */}
        <section className="dash-stats" aria-label={t("library.overviewHeader")}>
          <button
            type="button"
            className={`dash-stat${activeCount > 0 ? " is-primary" : ""}`}
            onClick={onFilterActive}
          >
            <span className="dash-stat-label">{t("dashboard.activeMods")}</span>
            <AnimatedCount value={activeCount} />
            <span className="dash-stat-sub tabular">
              {t("dashboard.activeModsSub", { total: mods.length })}
            </span>
          </button>

          <button type="button" className="dash-stat" onClick={onFilterAll}>
            <span className="dash-stat-label">{t("dashboard.installedMods")}</span>
            <AnimatedCount value={mods.length} />
            <span className="dash-stat-sub tabular">
              {characterCards.length === 1
                ? t("dashboard.installedCharsOne")
                : t("dashboard.installedChars", { count: characterCards.length })}
            </span>
          </button>

          <button
            type="button"
            className={`dash-stat${updateCount > 0 ? " is-info" : ""}`}
            disabled={updateCount === 0 && (checkingUpdates || !modsDirExists)}
            aria-disabled={
              updateCount === 0 && (checkingUpdates || !modsDirExists) ? "true" : undefined
            }
            onClick={updateCount > 0 ? onFilterUpdates : onCheckUpdates}
          >
            <span className="dash-stat-label">{t("dashboard.updatesAvailable")}</span>
            <AnimatedCount value={updateCount} />
            <span className="dash-stat-sub">
              {checkingUpdates
                ? t("dashboard.updatesChecking")
                : updateCount > 0
                  ? t("dashboard.updatesReview")
                  : t("dashboard.updatesCheck")}
            </span>
          </button>

          <button
            type="button"
            className={`dash-stat${overlapCount > 0 ? " is-warn" : ""}`}
            onClick={onOpenOverlaps}
          >
            <span className="dash-stat-label">{t("dashboard.overlaps")}</span>
            <AnimatedCount value={overlapCount} />
            <span className="dash-stat-sub">
              {overlapCount > 0 ? t("dashboard.overlapsReview") : t("dashboard.overlapsClear")}
            </span>
          </button>
        </section>

        {/* Character TCG grid */}
        {characterCards.length > 0 && (
          <section className="dash-section" aria-labelledby="dash-chars-title">
            <div className="dash-section-head">
              <h3 id="dash-chars-title" className="tactical-heading dash-section-title">
                {t("dashboard.charactersHeading")}
              </h3>
              <span className="count-pill tabular">{characterCards.length}</span>
            </div>

            <div className="tcg-grid">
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
                    className={`tcg-card${card.active > 0 ? " has-active" : ""}`}
                    style={accentStyle}
                    initial={reduce ? false : { opacity: 0, y: 10 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={cardTransition(index)}
                    onClick={() => onSelectCharacter(card.name)}
                  >
                    <span className="tcg-accent-bar" aria-hidden="true" />
                    <div className="tcg-art">
                      <TcgArtImage sources={artSources} initials={getInitials(card.name)} />
                    </div>
                    <div className="tcg-scrim" aria-hidden="true" />

                    {(card.hasUpdate || card.active > 0) && (
                      <div className="tcg-top">
                        <span>
                          {card.hasUpdate && (
                            <span className="badge badge-update tcg-badge">
                              {t("library.badgeUpdate")}
                            </span>
                          )}
                        </span>
                        {card.active > 0 && (
                          <span className="tcg-active-pill tabular">
                            <span className="tcg-active-dot" aria-hidden="true" />
                            {t("dashboard.activeBadge", { count: card.active })}
                          </span>
                        )}
                      </div>
                    )}

                    <div className="tcg-foot">
                      <span className="tcg-name">{card.name}</span>
                      <span className="tcg-meta mono-cell tabular">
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
          <section className="dash-section" aria-labelledby="dash-cats-title">
            <div className="dash-section-head">
              <h3 id="dash-cats-title" className="tactical-heading dash-section-title">
                {t("dashboard.categoriesHeading")}
              </h3>
              <span className="count-pill tabular">{categoryCards.length}</span>
            </div>

            <div className="dash-cat-grid">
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
                    className={`dash-cat-card${card.active > 0 ? " has-active" : ""}`}
                    initial={reduce ? false : { opacity: 0, y: 10 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={cardTransition(index)}
                    onClick={() => onSelectCharacter(card.name)}
                  >
                    <span className="tcg-accent-bar" aria-hidden="true" />
                    {card.name === UNSORTED_CHAR ? (
                      <span className="char-thumb char-thumb-icon" aria-hidden="true">
                        <UnsortedIcon />
                      </span>
                    ) : (
                      <CharacterAvatar name={card.name} sources={iconSources} />
                    )}
                    <span className="dash-cat-text">
                      <span className="dash-cat-name">{label}</span>
                      <span className="dash-cat-meta mono-cell tabular">
                        {card.total === 1
                          ? t("dashboard.cardStatsOne", { active: card.active })
                          : t("dashboard.cardStats", { active: card.active, total: card.total })}
                      </span>
                    </span>
                    {card.hasUpdate && (
                      <span className="badge badge-update">{t("library.badgeUpdate")}</span>
                    )}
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
