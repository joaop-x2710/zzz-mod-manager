export type DownloadMode = "Default" | "Automatic";
export type ConflictPolicy = "Replace" | "KeepBoth";
export type SortOption =
  | "Recent"
  | "Popular"
  | "Updated"
  | "MostLiked"
  | "MostViewed"
  | "Oldest";
export type ZzmiStatus = "ready" | "xxmi_without_zzmi" | "not_found";

export interface XxmiInstallProgress {
  stage: "downloading" | "launching" | "done" | "error";
  bytes: number;
  total: number;
  message: string | null;
}

export interface SettingsDto {
  mods_dir: string | null;
  mods_dir_exists: boolean;
  download_mode: DownloadMode;
  conflict_policy_remembered: ConflictPolicy | null;
  settings_corrupt: boolean;
  xxmi_exe: string | null;
  zzmi_status: ZzmiStatus;
}

export interface ZmmMeta {
  v: number;
  gb_id: number | null;
  file_id: number | null;
  file_name: string | null;
  character: string | null;
  character_id: number | null;
  installed_at: number | null;
  source_mdate: number | null;
  title: string | null;
  author: string | null;
  version: string | null;
  preview: string | null;
}

export interface GbRemoteFile {
  id: number;
  name: string;
  size: number;
  download_url: string;
  md5: string | null;
  date_added: number;
  description: string | null;
  download_count: number | null;
}

export interface ConflictReport {
  mod_id: string;
  hashes: string[];
}

export interface LibraryModDto {
  id: string;
  folder_name: string;
  display_name: string;
  path: string;
  group: string | null;
  enabled: boolean;
  character: string;
  character_id: number | null;
  preview_path: string | null;
  preview_paths?: string[];
  meta: ZmmMeta | null;
  meta_corrupt: boolean;
  has_update: boolean;
  update_file: GbRemoteFile | null;
  conflicts: ConflictReport[];
}

export interface OverlapMod {
  id: string;
  rank: number;
  wins: boolean;
}

export interface HashUse {
  sections: string[];
  files: string[];
}

export interface OverlapEntry {
  hash: string;
  /** Same order as OverlapGroup.mods */
  uses: HashUse[];
}

export interface OverlapGroup {
  key: string;
  ok: boolean;
  /** Current load order */
  mods: OverlapMod[];
  entries: OverlapEntry[];
  count: number;
}

export type ToggleOutcome =
  | {
      kind: "toggled";
      mod_entry: LibraryModDto;
      disabled_ids: string[];
    }
  | {
      kind: "conflict";
      conflicts: ConflictReport[];
    };

export interface Category {
  id: number;
  name: string;
  icon_url: string | null;
  item_count: number | null;
}

export interface GbImage {
  file: string | null;
  file_100: string | null;
  file_220: string | null;
  file_530: string | null;
  file_800: string | null;
  w_530: number | null;
  h_530: number | null;
}

export interface ContentRating {
  code: string;
  label: string;
}

export interface RootCategory {
  id: number;
  name: string;
  item_count: number;
  category_count: number;
  icon_url: string | null;
}

export interface TopSub {
  id: number;
  name: string;
  profile_url: string;
  image_url: string | null;
  thumb_url: string | null;
  period: string;
  visibility: string;
  submitter: string;
  like_count: number;
  root_category: string | null;
}

export interface ModSummary {
  id: number;
  name: string;
  submitter_name: string;
  thumb_url: string | null;
  like_count: number;
  download_count: number;
  view_count: number;
  date_added: number;
  date_modified: number;
  profile_url: string;
  category_id: number | null;
  category_name: string | null;
  visibility: string;
  has_content_ratings: boolean;
  was_featured: boolean;
  image_urls: GbImage[];
  thumb_aspect: number | null;
}

export interface Page<T> {
  records: T[];
  total_count: number;
  is_completed: boolean;
  page: number;
}

export interface ModProfile {
  id: number;
  name: string;
  description: string | null;
  submitter_name: string;
  category_id: number | null;
  category_name: string | null;
  super_category_id: number | null;
  preview_urls: string[];
  files: GbRemoteFile[];
  date_modified: number;
  profile_url: string;
  content_ratings: ContentRating[];
  visibility: string;
  download_count: number;
  like_count: number;
  view_count: number;
  date_added: number;
  image_urls: GbImage[];
}

export interface ChangeLogEntry {
  text: string;
  category: string;
}

export interface ModUpdate {
  id: number;
  name: string;
  version: string | null;
  date_added: number;
  profile_url: string;
  changes: ChangeLogEntry[];
  /** Raw HTML from GameBanana: pass through sanitizeHtmlToText. */
  text: string | null;
}

export interface RatingsEntry {
  id: number;
  ratings: ContentRating[];
}

export type DownloadStatus =
  | "Queued"
  | "Probing"
  | "Downloading"
  | "Verifying"
  | "Completed"
  | "Cancelled"
  | { Failed: string };

export interface DownloadProgress {
  id: number;
  mod_id: number;
  file_name: string;
  bytes: number;
  total: number;
  speed_bps: number;
  source: string;
  status: DownloadStatus;
}

export interface DownloadCountEntry {
  id: number;
  download_count: number;
}

export type KeybindField = "key" | "back";

export interface KeybindVar {
  name: string;
  values: string[];
}

export interface ModKeybind {
  file: string;
  section: string;
  label: string;
  key: string | null;
  key_line: number | null;
  back: string | null;
  back_line: number | null;
  kind: string | null;
  vars: KeybindVar[];
  original_key: string | null;
  original_back: string | null;
}
