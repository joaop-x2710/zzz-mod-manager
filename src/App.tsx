import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { open } from "@tauri-apps/plugin-dialog";
import { openUrl } from "@tauri-apps/plugin-opener";
import { t } from "./i18n";
import {
  assignCharacter,
  cancelDownload,
  checkUpdatesNow,
  deleteMod,
  detectZzmi,
  downloadMod,
  gbCharacters,
  gbProfile,
  getOverlaps,
  getSettings,
  importPaths,
  installXxmi,
  launchGame,
  listLibrary,
  loadFirst,
  openModFolder,
  setConflictPolicy,
  setDownloadMode,
  setOverlapOk,
  setZzmiFolder,
  syncShaderFixes,
  toggleMod,
  updateMod,
  type ShaderFixesReport,
} from "./api/tauri";
import type {
  Category,
  ConflictPolicy,
  DownloadMode,
  DownloadProgress,
  LibraryModDto,
  ModProfile,
  OverlapGroup,
  SettingsDto,
  XxmiInstallProgress,
} from "./types/ipc";
import { formatError, isDownloadActive } from "./utils/format";
import {
  KNOWN_RATINGS,
  loadContentMode,
  loadRatingLabels,
  loadRatingOff,
  saveContentMode,
  saveRatingLabels,
  saveRatingOff,
  type ContentMode,
} from "./contentMode";
import { HeaderBar, type AppTab } from "./components/HeaderBar";
import { LibraryView } from "./components/LibraryView";
import {
  LIB_PANEL_ID,
  LibraryTabs,
  OverlapsView,
  libTabId,
  type LibraryPane,
} from "./components/OverlapsView";
import { BrowseView } from "./components/BrowseView";
import { ProfileModal } from "./components/ProfileModal";
import { ConflictModal, type PendingConflictState } from "./components/ConflictModal";
import { SettingsView } from "./components/SettingsView";
import { DeleteModModal } from "./components/DeleteModModal";
import { ReinstallModal } from "./components/ReinstallModal";
import { ToastStack, type ToastItem, type ToastTone } from "./components/ui/ToastStack";

interface DownloadImportError {
  job_id: number;
  mod_id: number;
  file_name: string;
  error: string;
}

export function App() {
  const [activeTab, setActiveTab] = useState<AppTab>("library");
  const [libraryCharacter, setLibraryCharacter] = useState<string>("__ALL__");
  const [settings, setSettings] = useState<SettingsDto>({
    mods_dir: null,
    mods_dir_exists: false,
    download_mode: "Automatic",
    conflict_policy_remembered: null,
    settings_corrupt: false,
    xxmi_exe: null,
    zzmi_status: "not_found",
  });
  const [mods, setMods] = useState<LibraryModDto[]>([]);
  const [libraryLoading, setLibraryLoading] = useState(true);
  const [selectedModId, setSelectedModId] = useState<string | null>(null);
  const [categories, setCategories] = useState<Category[]>([]);
  const [libraryPane, setLibraryPane] = useState<LibraryPane>("mods");
  const [overlaps, setOverlaps] = useState<OverlapGroup[]>([]);
  const [loadFirstBusyId, setLoadFirstBusyId] = useState<string | null>(null);

  type NavEntry = { tab: AppTab; libraryPane: LibraryPane; libraryCharacter: string };
  const navHistoryRef = useRef<NavEntry[]>([
    { tab: "library", libraryPane: "mods", libraryCharacter: "__ALL__" },
  ]);
  const navIndexRef = useRef(0);

  const navigateTo = useCallback((patch: Partial<NavEntry>) => {
    const history = navHistoryRef.current;
    const current = history[navIndexRef.current];
    const next: NavEntry = {
      tab: patch.tab ?? current.tab,
      libraryPane: patch.libraryPane ?? current.libraryPane,
      libraryCharacter: patch.libraryCharacter ?? current.libraryCharacter,
    };
    if (
      next.tab === current.tab &&
      next.libraryPane === current.libraryPane &&
      next.libraryCharacter === current.libraryCharacter
    ) {
      return;
    }
    const truncated = history.slice(0, navIndexRef.current + 1);
    truncated.push(next);
    if (truncated.length > 50) truncated.shift();
    navHistoryRef.current = truncated;
    navIndexRef.current = truncated.length - 1;
    setActiveTab(next.tab);
    setLibraryPane(next.libraryPane);
    setLibraryCharacter(next.libraryCharacter);
  }, []);

  const [checkingUpdates, setCheckingUpdates] = useState(false);
  const [launchingGame, setLaunchingGame] = useState(false);
  const launchTimerRef = useRef<number | undefined>(undefined);
  const [detectingZzmi, setDetectingZzmi] = useState(false);
  const [installingXxmi, setInstallingXxmi] = useState(false);
  const [installProgress, setInstallProgress] = useState<XxmiInstallProgress | null>(null);
  const [busyToggleIds, setBusyToggleIds] = useState<Set<string>>(new Set());
  const [busyUpdateIds, setBusyUpdateIds] = useState<Set<string>>(new Set());
  const [pendingConflict, setPendingConflict] = useState<PendingConflictState | null>(null);
  const [resolvingConflict, setResolvingConflict] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<LibraryModDto | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [reinstallTarget, setReinstallTarget] = useState<LibraryModDto | null>(null);

  const [profileModId, setProfileModId] = useState<number | null>(null);
  const [profileData, setProfileData] = useState<ModProfile | null>(null);
  const [profileLoading, setProfileLoading] = useState(false);
  const profileReqIdRef = useRef(0);

  const [jobs, setJobs] = useState<DownloadProgress[]>([]);
  const [importErrors, setImportErrors] = useState<Map<number, string>>(new Map());
  const [downloadPing, setDownloadPing] = useState(0);
  const seenJobsRef = useRef<Set<number>>(new Set());
  const [contentMode, setContentMode] = useState<ContentMode>(loadContentMode);
  const [ratingOff, setRatingOff] = useState<Set<string>>(loadRatingOff);
  const [ratingLabels, setRatingLabels] = useState<Record<string, string>>(loadRatingLabels);
  const learnRatingLabels = useCallback((found: Record<string, string>) => {
    setRatingLabels((prev) => {
      const fresh = Object.entries(found).filter(([code, label]) => !(code in KNOWN_RATINGS) && prev[code] !== label);
      if (fresh.length === 0) return prev;
      const next = { ...prev, ...Object.fromEntries(fresh) };
      saveRatingLabels(next);
      return next;
    });
  }, []);
  const [windowDropActive, setWindowDropActive] = useState(false);
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const toastIdRef = useRef(0);

  const pushToast = useCallback((tone: ToastTone, text: string, title?: string) => {
    const id = ++toastIdRef.current;
    setToasts((prev) => [...prev.slice(-3), { id, tone, title, text }]);
  }, []);

  const dismissToast = useCallback((id: number) => {
    setToasts((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const reportError = useCallback(
    (text: string) => {
      pushToast("err", text);
    },
    [pushToast],
  );

  const reportShaderFixes = useCallback(
    (report: ShaderFixesReport) => {
      const parts = [];
      if (report.skipped_conflicts.length > 0)
        parts.push(t("shaderfixes.skipped", { count: report.skipped_conflicts.length }));
      if (report.failed.length > 0) parts.push(t("shaderfixes.failed", { count: report.failed.length }));
      if (parts.length > 0) pushToast("warn", parts.join(" "));
    },
    [pushToast],
  );

  const refreshLibrary = useCallback(async () => {
    const overlapsDone = getOverlaps().then(setOverlaps, (err) => reportError(formatError(err)));
    try {
      const list = await listLibrary();
      setMods(list);
      setSelectedModId((prev) => {
        if (prev && list.some((m) => m.id === prev)) return prev;
        return list[0]?.id ?? null;
      });
    } catch (err) {
      reportError(formatError(err));
    } finally {
      setLibraryLoading(false);
    }
    await overlapsDone;
  }, [reportError]);

  const refreshSettings = useCallback(async () => {
    try {
      const s = await getSettings();
      setSettings(s);
    } catch (err) {
      reportError(formatError(err));
    }
  }, [reportError]);

  // Initial bootstrap
  useEffect(() => {
    void refreshSettings();
    void refreshLibrary().then(() => syncShaderFixes().then(reportShaderFixes, () => {}));
    void gbCharacters()
      .then((cats) => setCategories(cats))
      .catch(() => {
        // Offline or unreachable GameBanana should not block local library startup.
      });
  }, [refreshSettings, refreshLibrary, reportShaderFixes]);

  // Backend Tauri events + window file drag-and-drop
  useEffect(() => {
    let unlistenProgress: (() => void) | undefined;
    let unlistenImportError: (() => void) | undefined;
    let unlistenLibrary: (() => void) | undefined;
    let unlistenUpdates: (() => void) | undefined;
    let unlistenShaderFixes: (() => void) | undefined;
    let unlistenXxmi: (() => void) | undefined;
    let unlistenDragDrop: (() => void) | undefined;
    let disposed = false;

    void listen<DownloadProgress>("download://progress", (event) => {
      const payload = event.payload;
      if (!seenJobsRef.current.has(payload.id)) {
        seenJobsRef.current.add(payload.id);
        setDownloadPing((n) => n + 1);
      }
      setJobs((prev) => {
        const idx = prev.findIndex((j) => j.id === payload.id);
        if (idx === -1) return [payload, ...prev];
        const next = [...prev];
        next[idx] = payload;
        return next;
      });
    }).then((fn) => {
      if (disposed) fn();
      else unlistenProgress = fn;
    });

    void listen<DownloadImportError>("download://import_error", (event) => {
      // Completed is not installed: this can arrive after the job finished and turns the row into an error.
      const { job_id, file_name, error } = event.payload;
      setImportErrors((prev) => new Map(prev).set(job_id, error));
      pushToast("err", t("downloads.importFailed", { name: file_name, error }));
    }).then((fn) => {
      if (disposed) fn();
      else unlistenImportError = fn;
    });

    void listen("library://changed", () => {
      void refreshLibrary();
    }).then((fn) => {
      if (disposed) fn();
      else unlistenLibrary = fn;
    });

    void listen("updates://changed", () => {
      void refreshLibrary();
    }).then((fn) => {
      if (disposed) fn();
      else unlistenUpdates = fn;
    });

    void listen<ShaderFixesReport>("shaderfixes://report", (event) => {
      reportShaderFixes(event.payload);
    }).then((fn) => {
      if (disposed) fn();
      else unlistenShaderFixes = fn;
    });

    void listen<XxmiInstallProgress>("xxmi://install_progress", (event) => {
      setInstallProgress(event.payload);
      if (event.payload.stage === "done" || event.payload.stage === "error") setInstallingXxmi(false);
    }).then((fn) => {
      if (disposed) fn();
      else unlistenXxmi = fn;
    });

    void getCurrentWebview()
      .onDragDropEvent((event) => {
        const kind = event.payload.type;
        if (kind === "enter" || kind === "over") {
          setWindowDropActive(true);
        } else if (kind === "leave") {
          setWindowDropActive(false);
        } else if (kind === "drop") {
          setWindowDropActive(false);
          const paths = event.payload.paths;
          if (paths.length > 0) {
            void importPaths(paths)
              .then((imported) => {
                pushToast("ok", t("status.imported", { count: imported.length }));
                if (imported[0]) setSelectedModId(imported[0].id);
                return refreshLibrary();
              })
              .catch((err) => reportError(formatError(err)));
          }
        }
      })
      .then((fn) => {
        if (disposed) fn();
        else unlistenDragDrop = fn;
      });

    return () => {
      disposed = true;
      unlistenProgress?.();
      unlistenImportError?.();
      unlistenLibrary?.();
      unlistenUpdates?.();
      unlistenShaderFixes?.();
      unlistenXxmi?.();
      unlistenDragDrop?.();
    };
  }, [refreshLibrary, reportError, reportShaderFixes, pushToast]);

  useEffect(() => {
    if (settings.zzmi_status === "ready") return;
    const onFocus = () => {
      void detectZzmi()
        .then((s) => {
          if (s.zzmi_status !== "ready") return;
          setSettings(s);
          return refreshLibrary();
        })
        .catch(() => {});
    };
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [settings.zzmi_status, refreshLibrary]);

  useEffect(() => () => window.clearTimeout(launchTimerRef.current), []);

  const installedGbIds = useMemo(() => {
    const set = new Set<number>();
    for (const m of mods) {
      if (m.meta?.gb_id != null) {
        set.add(m.meta.gb_id);
      }
    }
    return set;
  }, [mods]);

  const updateGbIds = useMemo(() => {
    const set = new Set<number>();
    for (const m of mods) {
      if (m.has_update && m.meta?.gb_id != null) {
        set.add(m.meta.gb_id);
      }
    }
    return set;
  }, [mods]);

  const knownCharacterCategories = useMemo(() => {
    const map = new Map<string, number>();
    for (const cat of categories) {
      map.set(cat.name, cat.id);
    }
    return map;
  }, [categories]);

  const updateCount = useMemo(
    () => mods.filter((m) => m.has_update).length,
    [mods],
  );

  const overlapCount = useMemo(() => overlaps.filter((g) => !g.ok).length, [overlaps]);

  const corruptMetaCount = useMemo(
    () => mods.filter((m) => m.meta_corrupt).length,
    [mods],
  );

  const handleCheckUpdates = async () => {
    setCheckingUpdates(true);
    try {
      const updatedIds = await checkUpdatesNow();
      await refreshLibrary();
      pushToast(
        updatedIds.length > 0 ? "info" : "ok",
        updatedIds.length > 0
          ? t("status.updatesFound", { count: updatedIds.length })
          : t("status.updatesNone"),
      );
    } catch (err) {
      reportError(formatError(err));
    } finally {
      setCheckingUpdates(false);
    }
  };

  const handleImportArchives = async () => {
    try {
      const selected = await open({
        multiple: true,
        filters: [
          {
            name: t("dialog.archives"),
            extensions: ["zip", "7z", "rar"],
          },
        ],
      });
      if (!selected) return;
      const paths = Array.isArray(selected) ? selected : [selected];
      if (paths.length === 0) return;
      const imported = await importPaths(paths);
      pushToast("ok", t("status.imported", { count: imported.length }));
      if (imported[0]) setSelectedModId(imported[0].id);
      await refreshLibrary();
    } catch (err) {
      reportError(formatError(err));
    }
  };

  const handleImportFolders = async () => {
    try {
      const selected = await open({
        directory: true,
        multiple: true,
      });
      if (!selected) return;
      const paths = Array.isArray(selected) ? selected : [selected];
      if (paths.length === 0) return;
      const imported = await importPaths(paths);
      pushToast("ok", t("status.imported", { count: imported.length }));
      if (imported[0]) setSelectedModId(imported[0].id);
      await refreshLibrary();
    } catch (err) {
      reportError(formatError(err));
    }
  };

  const handleOpenModsFolder = async (id: string | null) => {
    try {
      await openModFolder(id);
    } catch (err) {
      reportError(formatError(err));
    }
  };

  const handleToggleMod = async (mod: LibraryModDto) => {
    const nextEnabled = !mod.enabled;
    setBusyToggleIds((prev) => new Set(prev).add(mod.id));
    try {
      const outcome = await toggleMod(mod.id, nextEnabled, null, null);
      if (outcome.kind === "conflict") {
        setPendingConflict({
          modId: mod.id,
          modName: mod.meta?.title || mod.display_name,
          conflicts: outcome.conflicts,
        });
      } else {
        if (selectedModId === mod.id) {
          setSelectedModId(outcome.mod_entry.id);
        }
        await refreshLibrary();
      }
    } catch (err) {
      reportError(formatError(err));
    } finally {
      setBusyToggleIds((prev) => {
        const next = new Set(prev);
        next.delete(mod.id);
        return next;
      });
    }
  };

  const handleResolveConflict = async (policy: ConflictPolicy, remember: boolean) => {
    if (!pendingConflict) return;
    setResolvingConflict(true);
    try {
      const outcome = await toggleMod(
        pendingConflict.modId,
        true,
        policy,
        remember,
      );
      if (outcome.kind === "toggled") {
        if (selectedModId === pendingConflict.modId) {
          setSelectedModId(outcome.mod_entry.id);
        }
        setPendingConflict(null);
        await refreshLibrary();
        if (remember) {
          await refreshSettings();
        }
      }
    } catch (err) {
      reportError(formatError(err));
    } finally {
      setResolvingConflict(false);
    }
  };

  const handleLoadFirst = async (modId: string, groupModIds: string[]) => {
    // Captured before the call: the library://changed refresh may reset the selection first
    const selectedBefore = selectedModId;
    setLoadFirstBusyId(modId);
    try {
      const renamed = await loadFirst(modId, groupModIds);
      const next = selectedBefore ? renamed[selectedBefore] : undefined;
      if (next) setSelectedModId(next);
      await refreshLibrary();
    } catch (err) {
      reportError(formatError(err));
    } finally {
      setLoadFirstBusyId(null);
    }
  };

  const handleSetOverlapOk = async (key: string, ok: boolean) => {
    try {
      await setOverlapOk(key, ok);
      setOverlaps((prev) => prev.map((g) => (g.key === key ? { ...g, ok } : g)));
    } catch (err) {
      reportError(formatError(err));
    }
  };

  const handleAssignCharacter = async (
    modId: string,
    character: string,
    characterId: number | null,
  ) => {
    try {
      await assignCharacter(modId, character, characterId);
      await refreshLibrary();
    } catch (err) {
      reportError(formatError(err));
    }
  };

  const handleUpdateMod = async (modId: string, fileId: number | null = null) => {
    setBusyUpdateIds((prev) => new Set(prev).add(modId));
    try {
      const updated = await updateMod(modId, fileId);
      if (selectedModId === modId) {
        setSelectedModId(updated.id);
      }
      await refreshLibrary();
      pushToast(
        "ok",
        t("status.updatedMod", {
          name: updated.meta?.title || updated.display_name,
        }),
      );
    } catch (err) {
      reportError(formatError(err));
    } finally {
      setBusyUpdateIds((prev) => {
        const next = new Set(prev);
        next.delete(modId);
        return next;
      });
    }
  };

  const handleOpenProfile = useCallback(
    async (modId: number) => {
      const reqId = ++profileReqIdRef.current;
      setProfileModId(modId);
      setProfileData(null);
      setProfileLoading(true);
      try {
        const data = await gbProfile(modId);
        if (profileReqIdRef.current !== reqId) return;
        setProfileData(data);
      } catch (err) {
        if (profileReqIdRef.current !== reqId) return;
        reportError(formatError(err));
        setProfileModId(null);
      } finally {
        if (profileReqIdRef.current === reqId) {
          setProfileLoading(false);
        }
      }
    },
    [reportError],
  );

  const handleDownload = async (modId: number, fileId: number, _fileName: string) => {
    try {
      await downloadMod(modId, fileId);
    } catch (err) {
      reportError(formatError(err));
    }
  };

  const handleDeleteMod = async () => {
    if (!deleteTarget) return;
    const target = deleteTarget;
    setDeleting(true);
    setDeleteError(null);
    try {
      await deleteMod(target.id);
      if (selectedModId === target.id) setSelectedModId(null);
      setDeleteTarget(null);
      pushToast("ok", t("delete.done", { name: target.meta?.title || target.display_name }));
    } catch (err) {
      setDeleteError(formatError(err));
    } finally {
      setDeleting(false);
      // A partial remove_dir_all still changes the folder
      await refreshLibrary();
    }
  };

  // The installed file is replaced in place; any other picked file becomes a new mod
  const handleReinstall = (mod: LibraryModDto, profile: ModProfile, fileIds: number[]) => {
    setReinstallTarget(null);
    for (const id of fileIds) {
      if (id === mod.meta?.file_id) {
        void handleUpdateMod(mod.id, id);
      } else {
        void handleDownload(profile.id, id, profile.files.find((f) => f.id === id)?.name ?? "");
      }
    }
  };

  const handleCancelJob = async (jobId: number) => {
    try {
      await cancelDownload(jobId);
    } catch (err) {
      reportError(formatError(err));
    }
  };

  const handleBrowseZzmiFolder = async () => {
    try {
      const selected = await open({ directory: true });
      if (!selected || Array.isArray(selected)) return;
      const updated = await setZzmiFolder(selected);
      setSettings(updated);
      await refreshLibrary();
    } catch (err) {
      reportError(formatError(err));
    }
  };

  const handleLaunchGame = async () => {
    setLaunchingGame(true);
    window.clearTimeout(launchTimerRef.current);
    try {
      await launchGame();
      launchTimerRef.current = window.setTimeout(() => setLaunchingGame(false), 2500);
    } catch (err) {
      reportError(formatError(err));
      setLaunchingGame(false);
    }
  };

  const handleDetectZzmi = async () => {
    setDetectingZzmi(true);
    try {
      const updated = await detectZzmi();
      setSettings(updated);
      await refreshLibrary();
      if (updated.zzmi_status === "ready") pushToast("ok", t("zzmi.detectedToast"));
      else pushToast("warn", t("zzmi.notFoundToast"));
    } catch (err) {
      reportError(formatError(err));
    } finally {
      setDetectingZzmi(false);
    }
  };

  const handleInstallXxmi = async () => {
    setInstallingXxmi(true);
    setInstallProgress(null);
    try {
      await installXxmi();
      pushToast("info", t("zzmi.installerStarted"));
    } catch (err) {
      reportError(formatError(err));
      setInstallingXxmi(false);
    }
  };

  const handleOpenXxmiReleases = () => {
    void openUrl("https://github.com/SpectrumQT/XXMI-Launcher/releases/latest").catch((err) =>
      reportError(formatError(err)),
    );
  };

  const handleSetupZzmi = () => {
    if (!settings.mods_dir_exists) navigateTo({ tab: "library", libraryPane: "mods" });
    else navigateTo({ tab: "settings" });
  };

  const handleChangeDownloadMode = async (mode: DownloadMode) => {
    try {
      const updated = await setDownloadMode(mode);
      setSettings(updated);
    } catch (err) {
      reportError(formatError(err));
    }
  };

  const handleChangeConflictPolicy = async (policy: ConflictPolicy | null) => {
    try {
      const updated = await setConflictPolicy(policy);
      setSettings(updated);
    } catch (err) {
      reportError(formatError(err));
    }
  };

  // Mouse side buttons (Back = 3, Forward = 4) and Alt+Arrow navigation.
  useEffect(() => {
    const applyEntry = (entry: NavEntry) => {
      setActiveTab(entry.tab);
      setLibraryPane(entry.libraryPane);
      setLibraryCharacter(entry.libraryCharacter);
    };

    const goBack = () => {
      if (profileModId !== null) {
        profileReqIdRef.current += 1;
        setProfileModId(null);
        setProfileData(null);
        setProfileLoading(false);
        return;
      }
      if (pendingConflict !== null && !resolvingConflict) {
        setPendingConflict(null);
        return;
      }
      if (deleteTarget !== null && !deleting) {
        setDeleteTarget(null);
        return;
      }
      if (reinstallTarget !== null) {
        setReinstallTarget(null);
        return;
      }
      if (navIndexRef.current > 0) {
        navIndexRef.current -= 1;
        applyEntry(navHistoryRef.current[navIndexRef.current]);
      }
    };

    const goForward = () => {
      if (navIndexRef.current < navHistoryRef.current.length - 1) {
        navIndexRef.current += 1;
        applyEntry(navHistoryRef.current[navIndexRef.current]);
      }
    };

    const onMouseDown = (e: MouseEvent) => {
      if (e.button === 3 || e.button === 4) e.preventDefault();
    };
    const onMouseUp = (e: MouseEvent) => {
      if (e.button === 3) {
        e.preventDefault();
        goBack();
      } else if (e.button === 4) {
        e.preventDefault();
        goForward();
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (!e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
      if (e.key === "ArrowLeft") {
        e.preventDefault();
        goBack();
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        goForward();
      }
    };

    window.addEventListener("mousedown", onMouseDown);
    window.addEventListener("mouseup", onMouseUp);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("mousedown", onMouseDown);
      window.removeEventListener("mouseup", onMouseUp);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [profileModId, pendingConflict, resolvingConflict, deleteTarget, deleting, reinstallTarget]);

  return (
    <div className="app-shell">
      <HeaderBar
        activeTab={activeTab}
        onSelectTab={(tab) => navigateTo({ tab })}
        onCheckUpdates={handleCheckUpdates}
        checkingUpdates={checkingUpdates}
        onImportArchives={handleImportArchives}
        onOpenModsFolder={() => handleOpenModsFolder(null)}
        modsDirExists={settings.mods_dir_exists}
        updateCount={updateCount}
        contentMode={contentMode}
        onChangeContentMode={(mode) => {
          setContentMode(mode);
          saveContentMode(mode);
        }}
        ratingOff={ratingOff}
        ratingLabels={ratingLabels}
        onToggleRating={(code, checked) => {
          const next = new Set(ratingOff);
          if (checked) next.delete(code);
          else next.add(code);
          setRatingOff(next);
          saveRatingOff(next);
        }}
        jobs={jobs}
        importErrors={importErrors}
        downloadPing={downloadPing}
        onCancelJob={handleCancelJob}
        onDismissJob={(jobId) =>
          setJobs((prev) => prev.filter((j) => j.id !== jobId))
        }
        onClearFinished={() =>
          setJobs((prev) => prev.filter((j) => isDownloadActive(j.status)))
        }
        onGoBrowse={() => navigateTo({ tab: "browse" })}
        zzmiStatus={settings.zzmi_status}
        canLaunchGame={settings.zzmi_status === "ready" && settings.xxmi_exe !== null}
        launchingGame={launchingGame}
        onLaunchGame={handleLaunchGame}
        onSetupZzmi={handleSetupZzmi}
      />

      <div className="banner-stack">
        {settings.settings_corrupt && (
          <div className="banner banner-warn">{t("banner.corruptSettings")}</div>
        )}
        {corruptMetaCount > 0 && (
          <div className="banner banner-warn">
            {t("banner.corruptMeta", { count: corruptMetaCount })}
          </div>
        )}
      </div>

      <main className="app-main">
        {activeTab === "library" && (
          <LibraryTabs
            pane={libraryPane}
            onSelect={(pane) => navigateTo({ tab: "library", libraryPane: pane })}
            overlapCount={overlapCount}
          />
        )}
        {activeTab === "library" && (
          <div className="lib-panel" id={LIB_PANEL_ID} role="tabpanel" aria-labelledby={libTabId(libraryPane)}>
            {libraryPane === "overlaps" ? (
              <OverlapsView
                groups={overlaps}
                mods={mods}
                busyModId={loadFirstBusyId}
                onLoadFirst={handleLoadFirst}
                onSetOk={handleSetOverlapOk}
              />
            ) : (
              <LibraryView
                mods={mods}
                loading={libraryLoading}
                modsDirExists={settings.mods_dir_exists}
                selectedModId={selectedModId}
                selectedCharacter={libraryCharacter}
                onSelectCharacter={(charName) =>
                  navigateTo({ tab: "library", libraryPane: "mods", libraryCharacter: charName })
                }
                onSelectMod={setSelectedModId}
                onToggleMod={handleToggleMod}
                onAssignCharacter={handleAssignCharacter}
                onUpdateMod={handleUpdateMod}
                onOpenModFolder={(id) => handleOpenModsFolder(id)}
                onDeleteMod={(mod) => {
                  setDeleteError(null);
                  setDeleteTarget(mod);
                }}
                onReinstallMod={setReinstallTarget}
                onImportArchives={handleImportArchives}
                onImportFolders={handleImportFolders}
                onGoBrowse={() => navigateTo({ tab: "browse" })}
                zzmiStatus={settings.zzmi_status}
                installingXxmi={installingXxmi}
                installProgress={installProgress}
                detectingZzmi={detectingZzmi}
                onBrowseZzmiFolder={handleBrowseZzmiFolder}
                onInstallXxmi={handleInstallXxmi}
                onDetectZzmi={handleDetectZzmi}
                onOpenXxmiReleases={handleOpenXxmiReleases}
                busyToggleIds={busyToggleIds}
                busyUpdateIds={busyUpdateIds}
                knownCharacterCategories={knownCharacterCategories}
                categories={categories}
                overlapCount={overlapCount}
                checkingUpdates={checkingUpdates}
                onOpenOverlaps={() => navigateTo({ tab: "library", libraryPane: "overlaps" })}
                onCheckUpdates={handleCheckUpdates}
              />
            )}
          </div>
        )}

        {activeTab === "browse" && (
          <BrowseView
            categories={categories}
            installedGbIds={installedGbIds}
            updateGbIds={updateGbIds}
            contentMode={contentMode}
            ratingOff={ratingOff}
            onLearnRatingLabels={learnRatingLabels}
            onOpenProfile={handleOpenProfile}
            onError={reportError}
          />
        )}

        {activeTab === "settings" && (
          <SettingsView
            settings={settings}
            corruptMetaCount={corruptMetaCount}
            installingXxmi={installingXxmi}
            installProgress={installProgress}
            detectingZzmi={detectingZzmi}
            onBrowseZzmiFolder={handleBrowseZzmiFolder}
            onDetectZzmi={handleDetectZzmi}
            onInstallXxmi={handleInstallXxmi}
            onOpenXxmiReleases={handleOpenXxmiReleases}
            onChangeDownloadMode={handleChangeDownloadMode}
            onChangeConflictPolicy={handleChangeConflictPolicy}
          />
        )}
      </main>

      <ProfileModal
        modId={profileModId}
        profile={profileData}
        loading={profileLoading}
        isInstalled={profileModId !== null && installedGbIds.has(profileModId)}
        isDownloading={
          profileModId !== null &&
          jobs.some((j) => j.mod_id === profileModId && isDownloadActive(j.status))
        }
        installedMod={
          profileModId !== null
            ? (mods.find((m) => m.meta?.gb_id === profileModId && m.enabled) ??
              mods.find((m) => m.meta?.gb_id === profileModId) ??
              null)
            : null
        }
        togglingInstalled={
          profileModId !== null &&
          mods.some((m) => m.meta?.gb_id === profileModId && busyToggleIds.has(m.id))
        }
        modsDirExists={settings.mods_dir_exists}
        onClose={() => {
          profileReqIdRef.current += 1;
          setProfileModId(null);
          setProfileData(null);
          setProfileLoading(false);
        }}
        onDownload={handleDownload}
        onToggleMod={handleToggleMod}
        onDeleteMod={(mod) => {
          setDeleteError(null);
          setDeleteTarget(mod);
        }}
      />

      <ConflictModal
        pending={pendingConflict}
        mods={mods}
        busy={resolvingConflict}
        onResolve={handleResolveConflict}
        onCancel={() => setPendingConflict(null)}
      />

      <DeleteModModal
        mod={deleteTarget}
        busy={deleting}
        error={deleteError}
        onConfirm={handleDeleteMod}
        onCancel={() => setDeleteTarget(null)}
      />

      <ReinstallModal
        mod={reinstallTarget}
        modsDirExists={settings.mods_dir_exists}
        onConfirm={handleReinstall}
        onCancel={() => setReinstallTarget(null)}
      />

      {windowDropActive && (
        <div className="drop-overlay" aria-hidden="true">
          <div className="tactical-heading drop-overlay-title">{t("drop.title")}</div>
          <div className="drop-overlay-sub">{t("drop.subtitle")}</div>
        </div>
      )}

      <ToastStack toasts={toasts} onDismiss={dismissToast} />
    </div>
  );
}

export default App;
