# Notice

## Project License

ZZZ Mod Manager is licensed under the **GNU General Public License v3.0 (GPLv3)** (see [LICENSE](LICENSE)).

## Not affiliated

ZZZ Mod Manager is an unofficial fan project. It is not affiliated with, endorsed by or sponsored by HoYoverse / COGNOSPHERE or GameBanana. "Zenless Zone Zero" and related names, logos and artwork are trademarks and property of their owners.

Modifying a game client may be against the game's Terms of Service and can put your account at risk. You use this software at your own risk.

## Third-party content

- Mods are hosted by their authors on [GameBanana](https://gamebanana.com) and stay under the authors' own terms. This app only lists them through GameBanana's public API and downloads files you ask for.
- Character art shown in the app is loaded from external hosts (EnkaNetwork and the Zenless Zone Zero wiki on Fandom) at runtime. It is not stored in this repository and belongs to HoYoverse and the respective sites.

## Reference projects studied

- **ZZ-Model-Importer / ZZMI** (GPLv3)
- **XXMI-Launcher** (GPLv3)
- **Mods-Manager-for-3Dmigoto** (GPLv3)
- **PeakyModManager_v3** (MIT)
- **Deadlock Mod Manager** (GPLv3; studied for behavior and UX only, no code copied)
- **NotionMe/Mod-manager** (no license; studied for behavior only, no code copied)

## Third-party programs

- RAR archives are read by calling the system `bsdtar` (libarchive, BSD license) as an external program. No RAR code is distributed with the app.
- If `bsdtar` cannot read a RAR archive, the app falls back to a 7-Zip installed by the user, also called as an external program and not distributed with the app.
