import { useEffect, useState } from "react";
import { openUrl } from "@tauri-apps/plugin-opener";
import { t } from "../i18n";
import { Thumb } from "./Thumb";
import type { ModProfile } from "../types/ipc";
import { formatBytes, formatEpochDate, sanitizeHtmlToText } from "../utils/format";

interface ProfileModalProps {
  modId: number | null;
  profile: ModProfile | null;
  loading: boolean;
  isInstalled: boolean;
  modsDirExists: boolean;
  onClose: () => void;
  onDownload: (modId: number, fileId: number, fileName: string) => void;
}

export function ProfileModal({
  modId,
  profile,
  loading,
  isInstalled,
  modsDirExists,
  onClose,
  onDownload,
}: ProfileModalProps) {
  const [activePreviewIdx, setActivePreviewIdx] = useState(0);
  const [queuedFileIds, setQueuedFileIds] = useState<Set<number>>(new Set());

  useEffect(() => {
    setActivePreviewIdx(0);
    setQueuedFileIds(new Set());
  }, [modId]);

  useEffect(() => {
    if (modId === null) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        onClose();
      }
    };
    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
  }, [modId, onClose]);

  if (modId === null) return null;

  const activePreviewUrl =
    profile && profile.preview_urls.length > 0
      ? profile.preview_urls[Math.min(activePreviewIdx, profile.preview_urls.length - 1)]
      : null;

  const plainDescription = profile ? sanitizeHtmlToText(profile.description) : "";

  const handleOpenExternal = () => {
    if (!profile?.profile_url) return;
    if (
      profile.profile_url.startsWith("https://") ||
      profile.profile_url.startsWith("http://")
    ) {
      void openUrl(profile.profile_url);
    }
  };

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={profile?.name ?? t("profile.loading")}
      onClick={onClose}
    >
      <div className="drawer-panel" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div className="modal-title-wrap">
            <h2 className="tactical-heading modal-title">
              {profile ? profile.name : t("profile.loading")}
            </h2>
            {isInstalled && (
              <span className="badge badge-accent">{t("browse.installed")}</span>
            )}
          </div>
          <button type="button" className="action-btn" onClick={onClose}>
            {t("action.close")}
          </button>
        </div>

        {loading || !profile ? (
          <div className="empty-state">
            <p className="empty-copy">{t("profile.loading")}</p>
          </div>
        ) : (
          <div className="drawer-body">
            <div className="profile-meta-bar">
              <span>{t("profile.author", { name: profile.submitter_name || "-" })}</span>
              {profile.category_name && (
                <span>{t("profile.category", { name: profile.category_name })}</span>
              )}
              {profile.profile_url && (
                <button
                  type="button"
                  className="mini-btn"
                  onClick={handleOpenExternal}
                >
                  {t("profile.openExternal")}
                </button>
              )}
            </div>

            {activePreviewUrl && (
              <div className="profile-preview-section">
                <Thumb
                  src={activePreviewUrl}
                  alt={profile.name}
                  fit="contain"
                  eager
                  className="profile-preview-stage"
                />
                {profile.preview_urls.length > 1 && (
                  <div className="profile-preview-strip">
                    {profile.preview_urls.map((url, idx) => (
                      <button
                        key={url}
                        type="button"
                        className="strip-thumb-btn"
                        aria-pressed={idx === activePreviewIdx}
                        aria-label={t("profile.previewN", { n: idx + 1 })}
                        onClick={() => setActivePreviewIdx(idx)}
                      >
                        <img src={url} alt="" className="strip-thumb-img" loading="lazy" />
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

            <div className="profile-section">
              <h3 className="tactical-heading section-label">{t("profile.description")}</h3>
              <div className="profile-description">
                {plainDescription || t("profile.noDescription")}
              </div>
            </div>

            <div className="profile-section">
              <h3 className="tactical-heading section-label">
                {t("profile.filesHeader", { count: profile.files.length })}
              </h3>
              {profile.files.length === 0 ? (
                <p className="empty-copy">{t("profile.noFiles")}</p>
              ) : (
                <div className="profile-files-list">
                  {profile.files.map((file) => {
                    const isQueued = queuedFileIds.has(file.id);
                    const disabled = !modsDirExists || isQueued;
                    return (
                      <div key={file.id} className="profile-file-row">
                        <div className="profile-file-info">
                          <div className="profile-file-name">{file.name}</div>
                          <div className="profile-file-meta tabular">
                            <span>{formatBytes(file.size)}</span>
                            <span>{formatEpochDate(file.date_added)}</span>
                            {file.md5 && (
                              <span className="mono-cell">
                                {t("profile.md5", { hash: file.md5 })}
                              </span>
                            )}
                          </div>
                        </div>
                        <button
                          type="button"
                          className="btn-primary"
                          disabled={disabled}
                          aria-disabled={disabled ? "true" : undefined}
                          onClick={() => {
                            setQueuedFileIds((prev) => new Set(prev).add(file.id));
                            onDownload(profile.id, file.id, file.name);
                          }}
                        >
                          {isQueued ? t("profile.downloading") : t("profile.download")}
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
