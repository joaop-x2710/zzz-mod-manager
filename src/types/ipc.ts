export type DownloadMode = "Default" | "Automatic";
export type ConflictPolicy = "Replace" | "KeepBoth";
export type SortOption = "Recent" | "Popular" | "Updated";

export interface SettingsDto {
  mods_dir: string | null;
  mods_dir_exists: boolean;
  download_mode: DownloadMode;
  conflict_policy_remembered: ConflictPolicy | null;
  settings_corrupt: boolean;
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
  meta: ZmmMeta | null;
  meta_corrupt: boolean;
  has_update: boolean;
  update_file: GbRemoteFile | null;
  conflicts: ConflictReport[];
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
