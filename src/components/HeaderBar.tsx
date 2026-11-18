import { t } from "../i18n";

export type AppTab = "library" | "browse" | "settings";

interface HeaderBarProps {
  activeTab: AppTab;
  onSelectTab: (tab: AppTab) => void;
  onCheckUpdates: () => void;
  checkingUpdates: boolean;
  onImportArchives: () => void;
  onOpenModsFolder: () => void;
  modsDirExists: boolean;
  updateCount: number;
}

export function HeaderBar({
  activeTab,
  onSelectTab,
  onCheckUpdates,
  checkingUpdates,
  onImportArchives,
  onOpenModsFolder,
  modsDirExists,
  updateCount,
}: HeaderBarProps) {
  return (
    <header className="header-bar">
      <div className="header-brand">
        <span className="brand-pulse" aria-hidden="true" />
        <span className="brand-mark">{t("app.mark")}</span>
      </div>

      <nav className="header-tabs" aria-label="Primary navigation">
        <button
          type="button"
          className={`tab-btn ${activeTab === "library" ? "is-active" : ""}`}
          onClick={() => onSelectTab("library")}
        >
          {t("nav.library")}
          {updateCount > 0 && (
            <span className="tab-badge tabular" aria-label={`${updateCount} updates`}>
              {updateCount}
            </span>
          )}
        </button>
        <button
          type="button"
          className={`tab-btn ${activeTab === "browse" ? "is-active" : ""}`}
          onClick={() => onSelectTab("browse")}
        >
          {t("nav.browse")}
        </button>
        <button
          type="button"
          className={`tab-btn ${activeTab === "settings" ? "is-active" : ""}`}
          onClick={() => onSelectTab("settings")}
        >
          {t("nav.settings")}
        </button>
      </nav>

      <div className="header-actions">
        <button
          type="button"
          className="action-btn"
          onClick={onCheckUpdates}
          disabled={checkingUpdates || !modsDirExists}
          aria-disabled={checkingUpdates || !modsDirExists ? "true" : undefined}
        >
          {checkingUpdates ? t("action.checkingUpdates") : t("action.checkUpdates")}
        </button>
        <button
          type="button"
          className="action-btn action-accent"
          onClick={onImportArchives}
          disabled={!modsDirExists}
          aria-disabled={!modsDirExists ? "true" : undefined}
        >
          {t("action.import")}
        </button>
        <button
          type="button"
          className="action-btn"
          onClick={onOpenModsFolder}
          disabled={!modsDirExists}
          aria-disabled={!modsDirExists ? "true" : undefined}
        >
          {t("action.modsFolder")}
        </button>
      </div>
    </header>
  );
}
