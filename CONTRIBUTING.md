# Contributing

Thanks for helping. Small, focused pull requests get reviewed fastest.

## Setup

You need Node.js 22+, Rust stable and the [Tauri prerequisites](https://tauri.app/start/prerequisites/).

```bash
npm install
npm run tauri dev
```

## Before you open a pull request

```bash
npm run build
cd src-tauri
cargo test
cargo clippy --all-targets
```

- Keep one change per pull request and describe what you tested in the game or in the app.
- Do not commit game files, mods, extracted assets or character art. The app loads art from the web at runtime.
- Anything that unpacks archives or writes outside the mods folder needs a test, including a hostile-path case. See `src-tauri/src/library/import.rs` for the existing ones.
- New dependencies need a reason in the pull request. Prefer the standard library and what is already installed.
- Do not add code from projects whose license is not compatible with GPLv3.

## Reporting bugs

Use the bug template and include the app version, your Windows version, the XXMI version and, if you can, the log file `zmm.log` from the app data folder.

## Security

Do not open a public issue for security problems. See [SECURITY.md](SECURITY.md).
