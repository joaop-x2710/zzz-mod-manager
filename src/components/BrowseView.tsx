import { useEffect, useState } from "react";
import { t } from "../i18n";
import type { Category, ModSummary, Page, SortOption } from "../types/ipc";
import { gbList } from "../api/tauri";
import { formatError } from "../utils/format";

interface BrowseViewProps {
  categories: Category[];
  installedGbIds: Set<number>;
  onOpenProfile: (modId: number) => void;
  onError: (msg: string) => void;
}

export function BrowseView({
  categories,
  installedGbIds,
  onOpenProfile,
  onError,
}: BrowseViewProps) {
  const [selectedCategoryId, setSelectedCategoryId] = useState<number | null>(null);
  const [sort, setSort] = useState<SortOption>("Recent");
  const [searchDraft, setSearchDraft] = useState("");
  const [searchApplied, setSearchApplied] = useState("");
  const [page, setPage] = useState(1);
  const [data, setData] = useState<Page<ModSummary> | null>(null);
  const [loading, setLoading] = useState(false);

  // Debounce live typing into searchApplied.
  useEffect(() => {
    const next = searchDraft.trim();
    if (next === searchApplied) return;
    const timer = window.setTimeout(() => {
      setSearchApplied(next);
      setPage(1);
    }, 350);
    return () => window.clearTimeout(timer);
  }, [searchDraft, searchApplied]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);

    void gbList(
      selectedCategoryId,
      page,
      sort,
      searchApplied.length > 0 ? searchApplied : null,
    )
      .then((result) => {
        if (!cancelled) {
          setData(result);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          onError(formatError(err));
        }
      })
      .finally(() => {
        if (!cancelled) {
          setLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [selectedCategoryId, page, sort, searchApplied, onError]);

  const selectedCategoryName =
    selectedCategoryId === null
      ? t("browse.allSkins")
      : categories.find((c) => c.id === selectedCategoryId)?.name ?? t("browse.allSkins");

  const handleSelectCategory = (catId: number | null) => {
    setSelectedCategoryId(catId);
    setPage(1);
  };

  const handleSortChange = (nextSort: SortOption) => {
    setSort(nextSort);
    setPage(1);
  };

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = searchDraft.trim();
    setSearchApplied(trimmed);
    setPage(1);
  };

  const canGoNext = data ? !data.is_completed && data.records.length > 0 : false;
  const canGoPrev = page > 1;

  return (
    <div className="browse-grid">
      {/* Left column: Categories */}
      <aside className="browse-cats" aria-label={t("browse.categoriesHeader")}>
        <div className="col-header">
          <h2 className="tactical-heading col-title">{t("browse.categoriesHeader")}</h2>
        </div>

        <div className="cat-list" role="listbox" aria-label={t("browse.categoriesHeader")}>
          <button
            type="button"
            role="option"
            aria-selected={selectedCategoryId === null}
            className={`char-row ${selectedCategoryId === null ? "is-selected" : ""}`}
            onClick={() => handleSelectCategory(null)}
          >
            <span className="char-name">{t("browse.allSkins")}</span>
          </button>

          {categories.map((cat) => (
            <button
              key={cat.id}
              type="button"
              role="option"
              aria-selected={selectedCategoryId === cat.id}
              className={`char-row ${selectedCategoryId === cat.id ? "is-selected" : ""}`}
              onClick={() => handleSelectCategory(cat.id)}
            >
              <span className="cat-label">
                {cat.icon_url && (
                  <img src={cat.icon_url} alt="" className="cat-icon" loading="lazy" />
                )}
                <span className="char-name">{cat.name}</span>
              </span>
              {cat.item_count !== null && (
                <span className="char-count tabular">{cat.item_count}</span>
              )}
            </button>
          ))}
        </div>
      </aside>

      {/* Right area: Controls + Card grid */}
      <section className="browse-main" aria-label={selectedCategoryName}>
        <div className="browse-toolbar">
          <div className="browse-heading-wrap">
            <h2 className="tactical-heading col-title">{selectedCategoryName}</h2>
            {data && (
              <span className="count-pill tabular">
                {t("browse.totalResults", { count: data.total_count })}
              </span>
            )}
          </div>

          <div className="browse-controls">
            <form className="browse-search-form" onSubmit={handleSearchSubmit}>
              <input
                type="search"
                className="tactical-input"
                value={searchDraft}
                onChange={(e) => setSearchDraft(e.target.value)}
                placeholder={t("browse.searchPlaceholder")}
                aria-label={t("browse.searchPlaceholder")}
              />
              <button type="submit" className="action-btn">
                {t("browse.searchSubmit")}
              </button>
            </form>

            <select
              className="tactical-select"
              value={sort}
              onChange={(e) => handleSortChange(e.target.value as SortOption)}
              aria-label="Sort mods"
            >
              <option value="Recent">{t("browse.sortRecent")}</option>
              <option value="Popular">{t("browse.sortPopular")}</option>
              <option value="Updated">{t("browse.sortUpdated")}</option>
            </select>

            <div className="pagination-controls">
              <button
                type="button"
                className="action-btn"
                disabled={!canGoPrev || loading}
                aria-disabled={!canGoPrev || loading ? "true" : undefined}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
              >
                {t("browse.prev")}
              </button>
              <span className="page-indicator tabular">
                {t("browse.pageLabel", { page })}
              </span>
              <button
                type="button"
                className="action-btn"
                disabled={!canGoNext || loading}
                aria-disabled={!canGoNext || loading ? "true" : undefined}
                onClick={() => setPage((p) => p + 1)}
              >
                {t("browse.next")}
              </button>
            </div>
          </div>
        </div>

        <div className="browse-scroll">
          {loading && !data ? (
            <div className="empty-state">
              <p className="empty-copy">{t("browse.loading")}</p>
            </div>
          ) : !data || data.records.length === 0 ? (
            <div className="empty-state">
              <p className="empty-copy">{t("browse.empty")}</p>
            </div>
          ) : (
            <div className={`card-grid ${loading ? "is-loading" : ""}`}>
              {data.records.map((item) => {
                const isInstalled = installedGbIds.has(item.id);
                return (
                  <button
                    key={item.id}
                    type="button"
                    className="gb-card"
                    onClick={() => onOpenProfile(item.id)}
                  >
                    <div className="gb-card-thumb-wrap">
                      {item.thumb_url ? (
                        <img
                          src={item.thumb_url}
                          alt={item.name}
                          className="gb-card-thumb"
                          loading="lazy"
                        />
                      ) : (
                        <div className="gb-card-thumb-placeholder">
                          <span className="tactical-heading">{t("library.noPreview")}</span>
                        </div>
                      )}
                      {isInstalled && (
                        <span className="badge badge-accent gb-installed-badge">
                          {t("browse.installed")}
                        </span>
                      )}
                    </div>
                    <div className="gb-card-body">
                      <div className="gb-card-title">{item.name}</div>
                      <div className="gb-card-sub">
                        {t("browse.bySubmitter", { name: item.submitter_name || "-" })}
                      </div>
                      <div className="gb-card-stats tabular">
                        <span>{t("browse.downloads", { count: item.download_count })}</span>
                        <span>{t("browse.likes", { count: item.like_count })}</span>
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
