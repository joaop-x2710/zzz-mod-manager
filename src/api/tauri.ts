import { invoke } from "@tauri-apps/api/core";
import type {
  Category,
  ConflictPolicy,
  DownloadCountEntry,
  DownloadMode,
  KeybindField,
  LibraryModDto,
  ModKeybind,
  ModProfile,
  ModSummary,
  ModUpdate,
  OverlapGroup,
  Page,
  RatingsEntry,
  RootCategory,
  SettingsDto,
  SortOption,
  ToggleOutcome,
  TopSub,
} from "../types/ipc";

export const KNOWN_ZZZ_CHARACTERS: string[] = [
  "Ellen Joe",
  "Hoshimi Miyabi",
  "Jane Doe",
  "Zhu Yuan",
  "Qingyi",
  "Caesar King",
  "Burnice White",
  "Tsukishiro Yanagi",
  "Lighter",
  "Asaba Harumasa",
  "Astra Yao",
  "Evelyn Chevalier",
  "Anby Demara",
  "Nicole Demara",
  "Billy Kid",
  "Von Lycaon",
  "Alexandrina Sebastiane",
  "Corin Wickes",
  "Grace Howard",
  "Koleda Belobog",
  "Ben Bigger",
  "Anton Ivanov",
  "Soukaku",
  "Nekomata",
  "Soldier 11",
  "Lucy",
  "Piper Wheel",
  "Seth Lowell",
  "Belle",
  "Wise",
  "Pulchra",
  "Trigger",
  "Vivian",
  "Hugo Vlad",
  "Yixuan",
  "Ju Fufu",
  "Pan Yinhu",
  "Alice Thymefield",
  "Ukinami Yuzuha",
  "Seed",
  "Orphie",
  "Sunbringer",
  "Bangboo",
];

export function getSettings(): Promise<SettingsDto> {
  return invoke<SettingsDto>("get_settings");
}

export function setModsDir(path: string): Promise<SettingsDto> {
  return invoke<SettingsDto>("set_mods_dir", { path });
}

export function detectZzmi(): Promise<SettingsDto> {
  return invoke<SettingsDto>("detect_zzmi");
}

export function setZzmiFolder(path: string): Promise<SettingsDto> {
  return invoke<SettingsDto>("set_zzmi_folder", { path });
}

export function installXxmi(): Promise<string> {
  return invoke<string>("install_xxmi");
}

export function launchGame(): Promise<void> {
  return invoke<void>("launch_game");
}

export function setDownloadMode(mode: DownloadMode): Promise<SettingsDto> {
  return invoke<SettingsDto>("set_download_mode", { mode });
}

export function setConflictPolicy(policy: ConflictPolicy | null): Promise<SettingsDto> {
  return invoke<SettingsDto>("set_conflict_policy", { policy });
}

export function listLibrary(): Promise<LibraryModDto[]> {
  return invoke<LibraryModDto[]>("list_library");
}

export function toggleMod(
  id: string,
  enabled: boolean,
  policy: ConflictPolicy | null = null,
  remember: boolean | null = null,
): Promise<ToggleOutcome> {
  return invoke<ToggleOutcome>("toggle_mod", { id, enabled, policy, remember });
}

export function assignCharacter(
  id: string,
  character: string,
  characterId: number | null,
): Promise<LibraryModDto> {
  return invoke<LibraryModDto>("assign_character", { id, character, characterId });
}

export function importPaths(paths: string[]): Promise<LibraryModDto[]> {
  return invoke<LibraryModDto[]>("import_paths", { paths });
}

export function gbCharacters(rootId: number | null = null): Promise<Category[]> {
  return invoke<Category[]>("gb_characters", { rootId });
}

export function gbRootCategories(): Promise<RootCategory[]> {
  return invoke<RootCategory[]>("gb_root_categories");
}

export function gbTrending(): Promise<TopSub[]> {
  return invoke<TopSub[]>("gb_trending");
}

export function gbListFeatured(page: number, perPage: number): Promise<Page<ModSummary>> {
  return invoke<Page<ModSummary>>("gb_list_featured", { page, perPage });
}

export function gbList(
  categoryId: number | null,
  page: number,
  sort: SortOption,
  search: string | null,
  perPage: number | null = null,
): Promise<Page<ModSummary>> {
  return invoke<Page<ModSummary>>("gb_list", { categoryId, page, sort, search, perPage });
}

export function gbProfile(modId: number): Promise<ModProfile> {
  return invoke<ModProfile>("gb_profile", { modId });
}

export function gbUpdates(modId: number, page: number): Promise<Page<ModUpdate>> {
  return invoke<Page<ModUpdate>>("gb_updates", { modId, page });
}

export function gbContentRatings(ids: number[]): Promise<RatingsEntry[]> {
  return invoke<RatingsEntry[]>("gb_content_ratings", { ids });
}

export function gbDownloadCounts(ids: number[]): Promise<DownloadCountEntry[]> {
  return invoke<DownloadCountEntry[]>("gb_download_counts", { ids });
}

export function downloadMod(modId: number, fileId: number | null): Promise<number> {
  return invoke<number>("download", { modId, fileId });
}

export function cancelDownload(jobId: number): Promise<void> {
  return invoke<void>("cancel_download", { jobId });
}

export function updateMod(id: string, fileId: number | null = null): Promise<LibraryModDto> {
  return invoke<LibraryModDto>("update_mod", { id, fileId });
}

export function deleteMod(id: string): Promise<void> {
  return invoke<void>("delete_mod", { id });
}

export interface ShaderFixesReport {
  skipped_conflicts: string[];
  failed: string[];
}

export function syncShaderFixes(): Promise<ShaderFixesReport> {
  return invoke<ShaderFixesReport>("library_sync_shaderfixes");
}

export function getOverlaps(): Promise<OverlapGroup[]> {
  return invoke<OverlapGroup[]>("get_overlaps");
}

/** Resolves to old id -> new id for every renamed mod. */
export function loadFirst(modId: string, groupModIds: string[]): Promise<Record<string, string>> {
  return invoke<Record<string, string>>("load_first", { modId, groupModIds });
}

export function setOverlapOk(key: string, ok: boolean): Promise<void> {
  return invoke<void>("set_overlap_ok", { key, ok });
}

export function getModKeybinds(modId: string): Promise<ModKeybind[]> {
  return invoke<ModKeybind[]>("get_mod_keybinds", { modId });
}

export function setModKeybind(
  modId: string,
  file: string,
  section: string,
  field: KeybindField,
  value: string,
): Promise<void> {
  return invoke<void>("set_mod_keybind", { modId, file, section, field, value });
}

export function openModFolder(id: string | null): Promise<void> {
  return invoke<void>("open_mod_folder", { id });
}

export function checkUpdatesNow(): Promise<string[]> {
  return invoke<string[]>("check_updates_now");
}
