import { t } from "../i18n";
import type { ConflictPolicy, DownloadMode, SettingsDto, XxmiInstallProgress } from "../types/ipc";
import { Alert } from "./ui/alert";
import { Badge } from "./ui/badge";
import { Button } from "./ui/button";
import { RadioGroup, RadioGroupItem } from "./ui/radio-group";
import { Select } from "./ui/select";
import { XxmiProgress } from "./XxmiProgress";

interface SettingsViewProps {
  settings: SettingsDto;
  corruptMetaCount: number;
  installingXxmi: boolean;
  installProgress: XxmiInstallProgress | null;
  detectingZzmi: boolean;
  onBrowseZzmiFolder: () => void;
  onDetectZzmi: () => void;
  onInstallXxmi: () => void;
  onOpenXxmiReleases: () => void;
  onChangeDownloadMode: (mode: DownloadMode) => void;
  onChangeConflictPolicy: (policy: ConflictPolicy | null) => void;
}

const sectionClass =
  "flex flex-col gap-(--space-3) border-b border-border p-(--space-5) last:border-b-0";
const sectionLabelClass = "text-(length:--text-md) font-semibold text-foreground";
const pathBoxClass =
  "flex min-h-(--control-md) min-w-0 flex-1 items-center rounded-md border border-border bg-background px-(--space-3) font-mono text-(length:--text-sm) tracking-normal tabular-nums";

export function SettingsView({
  settings,
  corruptMetaCount,
  installingXxmi,
  installProgress,
  detectingZzmi,
  onBrowseZzmiFolder,
  onDetectZzmi,
  onInstallXxmi,
  onOpenXxmiReleases,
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
          <div className="flex items-center gap-(--space-3)">
            <h3 className={sectionLabelClass}>{t("settings.xxmiSection")}</h3>
            <Badge variant={settings.zzmi_status === "ready" ? "ok" : "warn"}>
              {settings.zzmi_status === "ready"
                ? t("settings.statusDetected")
                : settings.zzmi_status === "xxmi_without_zzmi"
                  ? t("zzmi.statusNoZzmi")
                  : t("settings.statusNotFound")}
            </Badge>
          </div>
          <div className="grid gap-(--space-1)">
            <span className="text-(length:--text-sm) text-muted-foreground">{t("settings.modsDirSection")}</span>
            <div className="flex items-center gap-(--space-3)">
              <div className={pathBoxClass}>
                <span className="truncate">{settings.mods_dir || t("settings.modsDirPlaceholder")}</span>
              </div>
              <Button variant="outline" onClick={onBrowseZzmiFolder}>
                {t("settings.browse")}
              </Button>
            </div>
          </div>
          <div className="grid gap-(--space-1)">
            <span className="text-(length:--text-sm) text-muted-foreground">{t("settings.xxmiExeLabel")}</span>
            <div className={pathBoxClass}>
              <span className="truncate">{settings.xxmi_exe || t("settings.xxmiExePlaceholder")}</span>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-(--space-2)">
            <Button variant="outline" onClick={onDetectZzmi} disabled={detectingZzmi}>
              {detectingZzmi ? t("zzmi.detecting") : t("settings.autoDetect")}
            </Button>
            <Button
              variant={settings.xxmi_exe ? "secondary" : "default"}
              onClick={onInstallXxmi}
              disabled={installingXxmi}
            >
              {settings.xxmi_exe
                ? installingXxmi
                  ? t("zzmi.repairingBtn")
                  : t("settings.repairXxmi")
                : installingXxmi
                  ? t("zzmi.installingBtn")
                  : t("settings.installXxmi")}
            </Button>
            <button
              type="button"
              className="text-(length:--text-xs) text-muted-foreground underline-offset-[0.2em] hover:text-foreground hover:underline"
              onClick={onOpenXxmiReleases}
            >
              {t("settings.githubReleases")}
            </button>
          </div>
          {(installingXxmi || installProgress?.stage === "downloading") && (
            <XxmiProgress progress={installProgress} />
          )}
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
