import { t } from "../i18n";
import type { ConflictPolicy, DownloadMode, SettingsDto } from "../types/ipc";
import { Alert } from "./ui/alert";
import { Badge } from "./ui/badge";
import { Button } from "./ui/button";
import { RadioGroup, RadioGroupItem } from "./ui/radio-group";
import { Select } from "./ui/select";

interface SettingsViewProps {
  settings: SettingsDto;
  corruptMetaCount: number;
  onBrowseModsDir: () => void;
  onChangeDownloadMode: (mode: DownloadMode) => void;
  onChangeConflictPolicy: (policy: ConflictPolicy | null) => void;
}

const sectionClass =
  "flex flex-col gap-(--space-3) border-b border-border p-(--space-5) last:border-b-0";
const sectionLabelClass = "text-(length:--text-md) font-semibold text-foreground";

export function SettingsView({
  settings,
  corruptMetaCount,
  onBrowseModsDir,
  onChangeDownloadMode,
  onChangeConflictPolicy,
}: SettingsViewProps) {
  const conflictValue = settings.conflict_policy_remembered ?? "ask";

  return (
    <div className="flex flex-1 items-start justify-center overflow-y-auto px-(--space-5) py-(--space-6)">
      <div className="w-full max-w-[46rem] overflow-hidden rounded-lg border border-border bg-card shadow-(--edge)">
        <div className="flex min-h-(--colhead-h) items-center gap-(--space-3) border-b border-border bg-background px-(--space-4)">
          <h2 className="truncate text-(length:--text-sm) font-semibold tracking-normal text-foreground">
            {t("settings.title")}
          </h2>
        </div>

        {settings.settings_corrupt && <Alert variant="warn">{t("banner.corruptSettings")}</Alert>}

        {corruptMetaCount > 0 && (
          <Alert variant="warn">{t("banner.corruptMeta", { count: corruptMetaCount })}</Alert>
        )}

        <section className={sectionClass}>
          <h3 className={sectionLabelClass}>{t("settings.modsDirSection")}</h3>
          <div className="flex items-center gap-(--space-3)">
            <div className="flex min-h-(--control-md) min-w-0 flex-1 items-center rounded-md border border-border bg-background px-(--space-3) font-mono text-(length:--text-sm) tracking-normal tabular-nums">
              <span className="truncate">{settings.mods_dir || t("settings.modsDirPlaceholder")}</span>
            </div>
            <Badge variant={settings.mods_dir_exists ? "ok" : "warn"}>
              {settings.mods_dir_exists
                ? t("settings.statusDetected")
                : t("settings.statusNotFound")}
            </Badge>
            <Button onClick={onBrowseModsDir}>{t("settings.browse")}</Button>
          </div>
        </section>

        <section className={sectionClass}>
          <h3 className={sectionLabelClass}>{t("settings.downloadModeSection")}</h3>
          <RadioGroup aria-label={t("settings.downloadModeSection")}>
            <RadioGroupItem
              name="download-mode"
              value="Default"
              checked={settings.download_mode === "Default"}
              onChange={() => onChangeDownloadMode("Default")}
              disabled={settings.settings_corrupt}
            >
              {t("settings.modeDefault")}
            </RadioGroupItem>
            <RadioGroupItem
              name="download-mode"
              value="Automatic"
              checked={settings.download_mode === "Automatic"}
              onChange={() => onChangeDownloadMode("Automatic")}
              disabled={settings.settings_corrupt}
            >
              {t("settings.modeAutomatic")}
            </RadioGroupItem>
          </RadioGroup>
        </section>

        <section className={sectionClass}>
          <h3 className={sectionLabelClass}>{t("settings.conflictSection")}</h3>
          <Select
            className="max-w-80"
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
          </Select>
        </section>
      </div>
    </div>
  );
}
