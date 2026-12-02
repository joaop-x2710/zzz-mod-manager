// Character detection and metadata helpers for Zenless Zone Zero mods.

use std::fs;
use std::path::Path;

struct CharacterRule {
    canonical: &'static str,
    /// Multi-word or distinctive aliases matched as substrings on stripped alphanumeric text
    /// or as exact tokens.
    full_aliases: &'static [&'static str],
    /// Short or common-word aliases that must match a whole word/camelCase token.
    word_aliases: &'static [&'static str],
}

const CHARACTER_RULES: &[CharacterRule] = &[
    CharacterRule {
        canonical: "Ellen Joe",
        full_aliases: &["ellenjoe"],
        word_aliases: &["ellen"],
    },
    CharacterRule {
        canonical: "Hoshimi Miyabi",
        full_aliases: &["hoshimimiyabi", "miyabi"],
        word_aliases: &[],
    },
    CharacterRule {
        canonical: "Jane Doe",
        full_aliases: &["janedoe"],
        word_aliases: &["jane"],
    },
    CharacterRule {
        canonical: "Zhu Yuan",
        full_aliases: &["zhuyuan"],
        word_aliases: &[],
    },
    CharacterRule {
        canonical: "Qingyi",
        full_aliases: &["qingyi"],
        word_aliases: &[],
    },
    CharacterRule {
        canonical: "Caesar King",
        full_aliases: &["caesarking"],
        word_aliases: &["caesar"],
    },
    CharacterRule {
        canonical: "Burnice White",
        full_aliases: &["burnicewhite", "burnice"],
        word_aliases: &[],
    },
    CharacterRule {
        canonical: "Tsukishiro Yanagi",
        full_aliases: &["tsukishiroyanagi", "yanagi"],
        word_aliases: &[],
    },
    CharacterRule {
        canonical: "Lighter",
        full_aliases: &["lighter"],
        word_aliases: &[],
    },
    CharacterRule {
        canonical: "Asaba Harumasa",
        full_aliases: &["asabaharumasa", "harumasa"],
        word_aliases: &[],
    },
    CharacterRule {
        canonical: "Astra Yao",
        full_aliases: &["astrayao"],
        word_aliases: &["astra"],
    },
    CharacterRule {
        canonical: "Evelyn Chevalier",
        full_aliases: &["evelynchevalier", "evelyn"],
        word_aliases: &[],
    },
    CharacterRule {
        canonical: "Anby Demara",
        full_aliases: &["anbydemara", "soldier0anby", "soldieranby", "sanby", "anby"],
        word_aliases: &[],
    },
    CharacterRule {
        canonical: "Nicole Demara",
        full_aliases: &["nicoledemara"],
        word_aliases: &["nicole"],
    },
    CharacterRule {
        canonical: "Billy Kid",
        full_aliases: &["billykid"],
        word_aliases: &["billy"],
    },
    CharacterRule {
        canonical: "Von Lycaon",
        full_aliases: &["vonlycaon", "lycaon"],
        word_aliases: &[],
    },
    CharacterRule {
        canonical: "Alexandrina Sebastiane",
        full_aliases: &["alexandrina"],
        word_aliases: &["rina"],
    },
    CharacterRule {
        canonical: "Corin Wickes",
        full_aliases: &["corinwickes"],
        word_aliases: &["corin"],
    },
    CharacterRule {
        canonical: "Grace Howard",
        full_aliases: &["gracehoward"],
        word_aliases: &["grace"],
    },
    CharacterRule {
        canonical: "Koleda Belobog",
        full_aliases: &["koledabelobog", "koleda"],
        word_aliases: &[],
    },
    CharacterRule {
        canonical: "Ben Bigger",
        full_aliases: &["benbigger"],
        word_aliases: &["ben"],
    },
    CharacterRule {
        canonical: "Anton Ivanov",
        full_aliases: &["antonivanov"],
        word_aliases: &["anton"],
    },
    CharacterRule {
        canonical: "Soukaku",
        full_aliases: &["soukaku"],
        word_aliases: &[],
    },
    CharacterRule {
        canonical: "Nekomata",
        full_aliases: &["nekonomiyamana", "nekomata"],
        word_aliases: &[],
    },
    CharacterRule {
        canonical: "Soldier 11",
        full_aliases: &["soldier11"],
        word_aliases: &["s11"],
    },
    CharacterRule {
        canonical: "Lucy",
        full_aliases: &["luciana"],
        word_aliases: &["lucy"],
    },
    CharacterRule {
        canonical: "Piper Wheel",
        full_aliases: &["piperwheel"],
        word_aliases: &["piper"],
    },
    CharacterRule {
        canonical: "Seth Lowell",
        full_aliases: &["sethlowell"],
        word_aliases: &["seth"],
    },
    CharacterRule {
        canonical: "Belle",
        full_aliases: &[],
        word_aliases: &["belle"],
    },
    CharacterRule {
        canonical: "Wise",
        full_aliases: &[],
        word_aliases: &["wise"],
    },
    CharacterRule {
        canonical: "Pulchra",
        full_aliases: &["pulchra"],
        word_aliases: &[],
    },
    CharacterRule {
        canonical: "Trigger",
        full_aliases: &[],
        word_aliases: &["trigger"],
    },
    CharacterRule {
        canonical: "Vivian",
        full_aliases: &["vivian"],
        word_aliases: &[],
    },
    CharacterRule {
        canonical: "Hugo Vlad",
        full_aliases: &["hugovlad"],
        word_aliases: &["hugo"],
    },
    CharacterRule {
        canonical: "Yixuan",
        full_aliases: &["yixuan"],
        word_aliases: &[],
    },
    CharacterRule {
        canonical: "Ju Fufu",
        full_aliases: &["jufufu"],
        word_aliases: &[],
    },
    CharacterRule {
        canonical: "Pan Yinhu",
        full_aliases: &["panyinhu"],
        word_aliases: &[],
    },
    CharacterRule {
        canonical: "Alice Thymefield",
        full_aliases: &["alicethymefield"],
        word_aliases: &["alice"],
    },
    CharacterRule {
        canonical: "Ukinami Yuzuha",
        full_aliases: &["yuzuha"],
        word_aliases: &[],
    },
    CharacterRule {
        canonical: "Seed",
        full_aliases: &[],
        word_aliases: &["seed"],
    },
    CharacterRule {
        canonical: "Orphie",
        full_aliases: &["orphie"],
        word_aliases: &["magus"],
    },
    CharacterRule {
        canonical: "Sunbringer",
        full_aliases: &[
            "sunbringer",
            "eldredasunbringer",
            "lindvernesunbringer",
            "dracaenesunbringer",
        ],
        word_aliases: &["eldreda", "lindverne", "dracaene"],
    },
    CharacterRule {
        canonical: "Bangboo",
        full_aliases: &["bangboo"],
        word_aliases: &[],
    },
];

pub const SUNBRINGER_CATEGORY_ID: u32 = 52084;

pub fn canonicalize_character(name: &str, id: Option<u32>) -> (String, Option<u32>) {
    if id.is_some_and(|v| matches!(v, 52084 | 52085 | 52086 | 52087)) {
        return ("Sunbringer".to_string(), Some(SUNBRINGER_CATEGORY_ID));
    }
    let stripped = normalize_stripped(name);
    if matches!(
        stripped.as_str(),
        "sunbringer"
            | "eldredasunbringer"
            | "lindvernesunbringer"
            | "dracaenesunbringer"
            | "eldreda"
            | "lindverne"
            | "dracaene"
    ) {
        return ("Sunbringer".to_string(), Some(SUNBRINGER_CATEGORY_ID));
    }
    (name.to_string(), id)
}

/// Strip leading `DISABLED_` / `DISABLED ` / `DISABLED` (case-insensitive) when followed by more text.
pub(crate) fn strip_disabled_for_match(name: &str) -> &str {
    if name
        .get(..9)
        .is_some_and(|p| p.eq_ignore_ascii_case("DISABLED_") || p.eq_ignore_ascii_case("DISABLED "))
        && name.len() > 9
    {
        return &name[9..];
    }
    if name
        .get(..8)
        .is_some_and(|p| p.eq_ignore_ascii_case("DISABLED"))
        && name.len() > 8
    {
        return &name[8..];
    }
    name
}

/// Normalize a candidate label to lowercase ASCII alphanumeric characters only.
fn normalize_stripped(input: &str) -> String {
    input
        .chars()
        .filter(char::is_ascii_alphanumeric)
        .map(|c| c.to_ascii_lowercase())
        .collect()
}

/// Split an identifier into lowercase ASCII alphanumeric tokens along delimiters and CamelCase boundaries.
fn tokenize_words(input: &str) -> Vec<String> {
    let mut tokens = Vec::new();
    let mut current = String::new();
    let chars: Vec<char> = input.chars().collect();

    for (i, &ch) in chars.iter().enumerate() {
        if !ch.is_ascii_alphanumeric() {
            if !current.is_empty() {
                tokens.push(std::mem::take(&mut current));
            }
            continue;
        }

        if !current.is_empty() && ch.is_ascii_uppercase() {
            let prev = chars[i - 1];
            let next_is_lower = chars
                .get(i + 1)
                .is_some_and(|n| n.is_ascii_lowercase());
            if prev.is_ascii_lowercase() || prev.is_ascii_digit() || (prev.is_ascii_uppercase() && next_is_lower) {
                tokens.push(std::mem::take(&mut current));
            }
        }
        current.push(ch.to_ascii_lowercase());
    }

    if !current.is_empty() {
        tokens.push(current);
    }
    tokens
}

fn match_candidate(raw: &str) -> Option<&'static str> {
    let cleaned = strip_disabled_for_match(raw);
    let stripped = normalize_stripped(cleaned);
    let tokens = tokenize_words(cleaned);

    if stripped.is_empty() && tokens.is_empty() {
        return None;
    }

    // Check full/distinctive aliases first so multi-word or longer names win over short names.
    for rule in CHARACTER_RULES {
        for &alias in rule.full_aliases {
            if stripped.contains(alias) {
                return Some(rule.canonical);
            }
        }
    }

    // Check word-boundary aliases against tokenized segments.
    for rule in CHARACTER_RULES {
        for &alias in rule.word_aliases {
            if tokens.iter().any(|t| t == alias) {
                return Some(rule.canonical);
            }
        }
    }

    None
}

fn collect_ini_stems(dir: &Path, out: &mut Vec<String>) {
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    let mut paths: Vec<_> = entries.filter_map(Result::ok).map(|e| e.path()).collect();
    paths.sort();

    for path in paths {
        let Some(name) = path.file_name().and_then(|n| n.to_str()) else {
            continue;
        };
        if name.starts_with('.') {
            continue;
        }
        if path.is_dir() {
            collect_ini_stems(&path, out);
        } else if path
            .extension()
            .and_then(|e| e.to_str())
            .is_some_and(|e| e.eq_ignore_ascii_case("ini"))
            && let Some(stem) = path.file_stem().and_then(|s| s.to_str())
        {
            out.push(stem.to_string());
        }
    }
}

/// Infer the ZZZ character name from the mod folder name and `.ini` file stems inside `mod_dir`.
/// Falls back to `"Unsorted"` if no character matches.
pub fn infer_character(mod_dir: &Path) -> String {
    if let Some(folder_name) = mod_dir.file_name().and_then(|n| n.to_str())
        && let Some(character) = match_candidate(folder_name)
    {
        return character.to_string();
    }

    let mut stems = Vec::new();
    collect_ini_stems(mod_dir, &mut stems);
    for stem in stems {
        if let Some(character) = match_candidate(&stem) {
            return character.to_string();
        }
    }

    "Unsorted".to_string()
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::TempDir;

    #[test]
    fn infer_character_on_real_mod_names_and_word_boundaries() {
        let tmp = TempDir::new().expect("temp dir");

        let cases = [
            ("Maid_Ellen_Joe_v2", "mod.ini", "Ellen Joe"),
            ("HoshimiMiyabi_Cyber", "miyabi.ini", "Hoshimi Miyabi"),
            ("DISABLED_S11_Tactical", "s11.ini", "Soldier 11"),
            ("JaneDoe_Casual", "jane.ini", "Jane Doe"),
            ("BenBigger_Armor", "ben.ini", "Ben Bigger"),
            ("Cool_Ben_Outfit", "body.ini", "Ben Bigger"),
            ("Soldier0Anby_Alt", "anby.ini", "Anby Demara"),
            ("Ju_Fufu_Spring", "mod.ini", "Ju Fufu"),
            ("Sunbringer_Default", "mod.ini", "Sunbringer"),
            ("Eldreda_Coat_Mod", "mod.ini", "Sunbringer"),
            ("Lindverne_Alt", "mod.ini", "Sunbringer"),
            ("Dracaene_Skin", "mod.ini", "Sunbringer"),
            ("Benevolent_Shader_Pack", "benevolent.ini", "Unsorted"),
            ("Otherwise_Seeded_UI", "seeded.ini", "Unsorted"),
            ("Random_Texture_Pack", "diffuse.ini", "Unsorted"),
        ];

        for (idx, (folder, ini_name, expected)) in cases.iter().enumerate() {
            let mod_dir = tmp.path().join(format!("{idx}")).join(folder);
            fs::create_dir_all(&mod_dir).expect("create mod dir");
            fs::write(mod_dir.join(ini_name), "[Constants]\n").expect("write ini");
            assert_eq!(
                infer_character(&mod_dir),
                *expected,
                "failed for folder={folder}, ini={ini_name}"
            );
        }
    }

    #[test]
    fn canonicalize_character_unifies_sunbringer_variants() {
        assert_eq!(
            canonicalize_character("Eldreda Sunbringer", Some(52085)),
            ("Sunbringer".to_string(), Some(52084))
        );
        assert_eq!(
            canonicalize_character("Lindverne Sunbringer", Some(52086)),
            ("Sunbringer".to_string(), Some(52084))
        );
        assert_eq!(
            canonicalize_character("Dracaene Sunbringer", Some(52087)),
            ("Sunbringer".to_string(), Some(52084))
        );
        assert_eq!(
            canonicalize_character("Eldreda Sunbringer", None),
            ("Sunbringer".to_string(), Some(52084))
        );
        assert_eq!(
            canonicalize_character("", Some(52085)),
            ("Sunbringer".to_string(), Some(52084))
        );
        assert_eq!(
            canonicalize_character("Ellen Joe", Some(30310)),
            ("Ellen Joe".to_string(), Some(30310))
        );
    }
}
