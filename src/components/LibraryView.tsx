import { useEffect, useMemo, useState } from "react";
import { convertFileSrc } from "@tauri-apps/api/core";
import { t } from "../i18n";
import type { LibraryModDto } from "../types/ipc";
import { KNOWN_ZZZ_CHARACTERS } from "../api/tauri";

interface LibraryViewProps {
  mods: LibraryModDto[];
  loading: boolean;
  modsDirExists: boolean;
  selectedModId: string | null;
  onSelectMod: (id: string) => void;
  onToggleMod: (mod: LibraryModDto) => void;
  onAssignCharacter: (modId: string, character: string, characterId: number | null) => void;
  onUpdateMod: (modId: string) => void;
  onOpenModFolder: (modId: string) => void;
  onImportArchives: () => void;
  onImportFolders: () => void;
  onGoBrowse: () => void;
  onGoSettings: () => void;
  busyToggleIds: Set<string>;
  busyUpdateIds: Set<string>;
  knownCharacterCategories: Map<string, number>;
}

const ALL_FILTER = "__ALL__";
const UNSORTED_CHAR = "Unsorted";

export function LibraryView({
  mods,
  loading,
  modsDirExists,
  selectedModId,
  onSelectMod,
  onToggleMod,
  onAssignCharacter,
  onUpdateMod,
  onOpenModFolder,
  onImportArchives,
  onImportFolders,
  onGoBrowse,
  onGoSettings,
  busyToggleIds,
  busyUpdateIds,
  knownCharacterCategories,
}: LibraryViewProps) {
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedCharacter, setSelectedCharacter] = useState<string>(ALL_FILTER);
  const [draggingModId, setDraggingModId] = useState<string | null>(null);
  const [dropTargetChar, setDropTargetChar] = useState<string | null>(null);
  const [imgFailedPath, setImgFailedPath] = useState<string | null>(null);

  const normalizedQuery = searchQuery.trim().toLowerCase();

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
        (mod.meta?.author?.toLowerCase().includes(normalizedQuery) ?? false);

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
      }

      if (!normalizedQuery) return true;
      return (
        mod.display_name.toLowerCase().includes(normalizedQuery) ||
        mod.id.toLowerCase().includes(normalizedQuery) ||
        (mod.group?.toLowerCase().includes(normalizedQuery) ?? false) ||
        charName.toLowerCase().includes(normalizedQuery) ||
        (mod.meta?.author?.toLowerCase().includes(normalizedQuery) ?? false)
      );
    });
  }, [mods, selectedCharacter, normalizedQuery]);

  const selectedMod = useMemo(
    () => mods.find((m) => m.id === selectedModId) ?? null,
    [mods, selectedModId],
  );

  // Reset image error state when switching mods or preview paths.
  useEffect(() => {
    setImgFailedPath(null);
  }, [selectedMod?.preview_path, selectedMod?.id]);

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

  const previewSrc =
    selectedMod?.preview_path && selectedMod.preview_path !== imgFailedPath
      ? convertFileSrc(selectedMod.preview_path)
      : null;

  const selectedHeaderLabel =
    selectedCharacter === ALL_FILTER
      ? t("library.allCharacters")
      : selectedCharacter === UNSORTED_CHAR
        ? t("library.unsortedLabel")
        : selectedCharacter;

  return (
    <div className="library-grid">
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
            onClick={() => setSelectedCharacter(ALL_FILTER)}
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
                className={`char-row ${selectedCharacter === charName ? "is-selected" : ""} ${isDropTarget ? "is-drop-target" : ""}`}
                onClick={() => setSelectedCharacter(charName)}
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
            onClick={() => setSelectedCharacter(UNSORTED_CHAR)}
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

      {/* Column 2: Mods list */}
      <section className="lib-col lib-mods" aria-label={t("library.modsHeader")}>
        <div className="col-header col-header-split">
          <div className="col-title-group">
            <h2 className="tactical-heading col-title">{selectedHeaderLabel}</h2>
            <span className="count-pill tabular">{filteredMods.length}</span>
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
        ) : filteredMods.length === 0 ? (
          <div className="empty-state">
            <p className="empty-copy">{t("library.filteredEmpty")}</p>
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
                  className={`mod-row ${isSelected ? "is-selected" : ""} ${mod.enabled ? "is-enabled" : ""} ${draggingModId === mod.id ? "is-dragging" : ""}`}
                  onClick={() => onSelectMod(mod.id)}
                >
                  <button
                    type="button"
                    className={`toggle-box tabular ${mod.enabled ? "is-on" : ""}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      if (!isToggling) onToggleMod(mod);
                    }}
                    disabled={isToggling}
                    aria-disabled={isToggling ? "true" : undefined}
                    aria-pressed={mod.enabled}
                    aria-label={`${mod.enabled ? "Disable" : "Enable"} ${mod.display_name}`}
                  >
                    {mod.enabled ? "[x]" : "[ ]"}
                  </button>

                  <div className="mod-row-main">
                    <div className="mod-row-title">{mod.display_name}</div>
                    {mod.group && <div className="mod-row-group">{mod.group}</div>}
                  </div>

                  <div className="mod-row-badges">
                    {mod.has_update && (
                      <span className="badge badge-accent">{t("library.badgeUpdate")}</span>
                    )}
                    {mod.conflicts.length > 0 && (
                      <span className="badge badge-warn">{t("library.badgeConflict")}</span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Column 3: Detail pane */}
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
            <div className="detail-preview-frame">
              {previewSrc ? (
                <img
                  src={previewSrc}
                  alt={selectedMod.meta?.title || selectedMod.display_name}
                  className="detail-preview-img"
                  onError={() => setImgFailedPath(selectedMod.preview_path)}
                />
              ) : (
                <div className="detail-preview-placeholder">
                  <span className="tactical-heading">{t("library.noPreview")}</span>
                </div>
              )}
            </div>

            <div className="detail-title-block">
              <h3 className="tactical-heading detail-title">
                {selectedMod.meta?.title || selectedMod.display_name}
              </h3>
              <div className="detail-badges">
                {selectedMod.has_update && (
                  <span className="badge badge-accent">{t("library.badgeUpdate")}</span>
                )}
                {selectedMod.conflicts.length > 0 && (
                  <span className="badge badge-warn">{t("library.badgeConflict")}</span>
                )}
              </div>
            </div>

            {selectedMod.meta_corrupt && (
              <div className="inline-warn">{t("library.corruptMetaNote")}</div>
            )}

            <div className="detail-actions-row">
              <button
                type="button"
                className={`btn-toggle-state ${selectedMod.enabled ? "is-on" : ""}`}
                onClick={() => onToggleMod(selectedMod)}
                disabled={busyToggleIds.has(selectedMod.id)}
                aria-disabled={busyToggleIds.has(selectedMod.id) ? "true" : undefined}
              >
                {selectedMod.enabled ? t("library.statusOn") : t("library.statusOff")}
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
            </div>

            <dl className="detail-meta-grid">
              <div className="meta-row">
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
              </div>

              <div className="meta-row">
                <dt>{t("library.fieldAuthor")}</dt>
                <dd>{selectedMod.meta?.author || "-"}</dd>
              </div>

              <div className="meta-row">
                <dt>{t("library.fieldFile")}</dt>
                <dd className="mono-cell">
                  {[selectedMod.meta?.file_name, selectedMod.meta?.version]
                    .filter(Boolean)
                    .join(" / ") || "-"}
                </dd>
              </div>

              <div className="meta-row">
                <dt>{t("library.fieldFolderId")}</dt>
                <dd className="mono-cell">{selectedMod.id}</dd>
              </div>
            </dl>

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
    </div>
  );
}
