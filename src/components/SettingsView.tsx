import { t } from "../i18n";
import type { ConflictPolicy, DownloadMode, SettingsDto } from "../types/ipc";

interface SettingsViewProps {
  settings: SettingsDto;
  corruptMetaCount: number;
  onBrowseModsDir: () => void;
  onChangeDownloadMode: (mode: DownloadMode) => void;
  onChangeConflictPolicy: (policy: ConflictPolicy | null) => void;
}

export function SettingsView({
  settings,
  corruptMetaCount,
  onBrowseModsDir,
  onChangeDownloadMode,
  onChangeConflictPolicy,
}: SettingsViewProps) {
  const conflictValue = settings.conflict_policy_remembered ?? "ask";

  return (
    <div className="settings-container">
      <div className="settings-panel">
        <div className="col-header">
          <h2 className="tactical-heading col-title">{t("settings.title")}</h2>
        </div>

        {settings.settings_corrupt && (
          <div className="banner banner-warn">{t("banner.corruptSettings")}</div>
        )}

        {corruptMetaCount > 0 && (
          <div className="banner banner-warn">
            {t("banner.corruptMeta", { count: corruptMetaCount })}
          </div>
        )}

        <section className="settings-section">
          <h3 className="tactical-heading section-label">{t("settings.modsDirSection")}</h3>
          <div className="settings-dir-row">
            <div className="settings-dir-path mono-cell">
              <span>{settings.mods_dir || t("settings.modsDirPlaceholder")}</span>
            </div>
            <span
              className={`badge ${settings.mods_dir_exists ? "badge-ok" : "badge-warn"}`}
            >
              {settings.mods_dir_exists
                ? t("settings.statusDetected")
                : t("settings.statusNotFound")}
            </span>
            <button type="button" className="btn-primary" onClick={onBrowseModsDir}>
              {t("settings.browse")}
            </button>
          </div>
        </section>

        <section className="settings-section">
          <h3 className="tactical-heading section-label">
            {t("settings.downloadModeSection")}
          </h3>
          <div className="radio-group" role="radiogroup" aria-label={t("settings.downloadModeSection")}>
            <label className="radio-row">
              <input
                type="radio"
                name="download-mode"
                value="Default"
                checked={settings.download_mode === "Default"}
                onChange={() => onChangeDownloadMode("Default")}
                disabled={settings.settings_corrupt}
              />
              <span>{t("settings.modeDefault")}</span>
            </label>
            <label className="radio-row">
              <input
                type="radio"
                name="download-mode"
                value="Automatic"
                checked={settings.download_mode === "Automatic"}
                onChange={() => onChangeDownloadMode("Automatic")}
                disabled={settings.settings_corrupt}
              />
              <span>{t("settings.modeAutomatic")}</span>
            </label>
          </div>
        </section>

        <section className="settings-section">
          <h3 className="tactical-heading section-label">
            {t("settings.conflictSection")}
          </h3>
          <select
            className="tactical-select settings-select"
            value={conflictValue}
            disabled={settings.settings_corrupt}
            aria-disabled={settings.settings_corrupt ? "true" : undefined}
            aria-label={t("settings.conflictSection")}
            onChange={(e) => {
              const val = e.target.value;
              onChangeConflictPolicy(val === "ask" ? null : (val as ConflictPolicy));
            }}
          >
            <option value="ask">{t("settings.conflictAsk")}</option>
            <option value="Replace">{t("settings.conflictReplace")}</option>
            <option value="KeepBoth">{t("settings.conflictKeepBoth")}</option>
          </select>
        </section>
      </div>
    </div>
  );
}
