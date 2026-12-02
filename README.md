<div align="center">

<img src="src-tauri/icons/128x128.png" alt="ZZZ Mod Manager" width="96" height="96">

# ZZZ Mod Manager

**A fast mod manager for Zenless Zone Zero, with a built-in GameBanana browser.**

[Download](https://github.com/joaop-x2710/zzz-mod-manager/releases/latest) · [Report a bug](https://github.com/joaop-x2710/zzz-mod-manager/issues/new?template=bug_report.yml) · [Request a feature](https://github.com/joaop-x2710/zzz-mod-manager/issues/new?template=feature_request.yml)

[![Release](https://img.shields.io/github/v/release/joaop-x2710/zzz-mod-manager?style=flat-square&color=E8FF2A&labelColor=111)](https://github.com/joaop-x2710/zzz-mod-manager/releases/latest)
[![License: GPL v3](https://img.shields.io/badge/license-GPLv3-E8FF2A?style=flat-square&labelColor=111)](LICENSE)
[![Tauri 2](https://img.shields.io/badge/Tauri-2-E8FF2A?style=flat-square&labelColor=111)](https://tauri.app)
[![Windows](https://img.shields.io/badge/platform-Windows-E8FF2A?style=flat-square&labelColor=111)](#installation)

</div>

> [!WARNING]
> This is an unofficial fan project, not affiliated with HoYoverse or GameBanana. Modding the game may violate its Terms of Service and can put your account at risk. Use it at your own risk. See [NOTICE.md](NOTICE.md).

<p align="center">
  <img src="docs/screenshots/library.png" alt="Library overview with active mods, characters and the Play ZZZ button" width="900">
</p>

## What it does

- **Browse GameBanana** without leaving the app: trending, categories, per-character skins, search, changelogs and the file list of each mod.
- **Library** of the mods you installed: enable or disable with one switch, group by character, see which file each variant came from.
- **Conflict handling**: when two mods fight over the same character, pick which one stays active. The Overlaps tab finds mods that share hashes and lets you set the load order.
- **ShaderFixes sync**: mods that ship a `ShaderFixes` folder work without copying files by hand, and the app never touches files it did not put there.
- **Updates**: checks installed mods against GameBanana and updates in place, keeping your `.ini` values.
- **XXMI/ZZMI setup**: finds your install, or downloads the official XXMI Launcher and repairs it. `Play ZZZ` starts the game through XXMI.
- **Content filter**: show, blur, hide or show only adult-rated mods, per rating.
- **Import** `.zip`, `.7z`, `.rar` and plain folders. Archive paths are validated before anything is extracted.

## Screenshots

| Browse GameBanana | Mod details |
| --- | --- |
| <img src="docs/screenshots/browse.png" alt="Browse home with the trending mods from GameBanana"> | <img src="docs/screenshots/mod-details.png" alt="Mod details with preview, changelog and file list"> |

<p align="center">
  <img src="docs/screenshots/inspector.png" alt="Library with the mod inspector open" width="900">
</p>

## Installation

1. Install [XXMI Launcher](https://github.com/SpectrumQT/XXMI-Launcher) with the ZZMI profile, or let the app do it for you on first run.
2. Download the latest `.msi` from [Releases](https://github.com/joaop-x2710/zzz-mod-manager/releases/latest) and run it.
3. Windows SmartScreen may warn about an unknown publisher, because the installer is not code-signed yet. Choose **More info**, then **Run anyway**.

**RAR files** are read by `bsdtar`, which ships with Windows 10 and 11. If a RAR has file names outside your Windows code page (for example Chinese or Japanese), install [7-Zip](https://www.7-zip.org) and the app will use it automatically.

## Build from source

You need [Node.js](https://nodejs.org) 22+, [Rust](https://rustup.rs) stable and the [Tauri prerequisites](https://tauri.app/start/prerequisites/) for Windows.

```bash
npm install
npm run tauri dev
```

```bash
cd src-tauri && cargo test
npm run tauri build -- --bundles msi
```

## Roadmap

- Linux support (folder-only mode first: Library, Browse and ShaderFixes; no game launcher)
- Code-signed installer
- More languages

## Contributing

Issues and pull requests are welcome. Read [CONTRIBUTING.md](CONTRIBUTING.md) first.

## Credits

[XXMI](https://github.com/SpectrumQT/XXMI-Launcher) and ZZMI make this possible. Mods come from [GameBanana](https://gamebanana.com) and belong to their authors. The UX of the conflict flow was inspired by [Deadlock Mod Manager](https://github.com/deadlock-mod-manager/deadlock-mod-manager). Character art is loaded from EnkaNetwork and the Zenless Zone Zero wiki.

## License

[GPL-3.0-only](LICENSE). Third-party notes are in [NOTICE.md](NOTICE.md).

---

<details>
<summary><b>Português</b></summary>

Gerenciador de mods não oficial para Zenless Zone Zero, com navegador do GameBanana embutido. Instale o XXMI Launcher (ou deixe o app instalar), baixe o `.msi` em [Releases](https://github.com/joaop-x2710/zzz-mod-manager/releases/latest) e execute. O Windows pode mostrar um aviso do SmartScreen porque o instalador ainda não é assinado.

Projeto de fã, sem vínculo com a HoYoverse nem com o GameBanana. Usar mods pode violar os Termos de Serviço do jogo e colocar a sua conta em risco.

RAR é lido pelo `bsdtar` do Windows. Se o arquivo tiver nomes fora da página de código do seu Windows (chinês, japonês), instale o 7-Zip e o app passa a usá-lo sozinho.

</details>
