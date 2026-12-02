# Notice

## Project License

ZZZ Mod Manager is licensed under the **GNU General Public License v3.0 (GPLv3)** (see [LICENSE](LICENSE)).

## Reference Repositories Studied

- **ZZ-Model-Importer** (GPLv3)
- **XXMI-Launcher** (GPLv3)
- **Mods-Manager-for-3Dmigoto** (GPLv3)
- **PeakyModManager_v3** (MIT)
- **Deadlock Mod Manager** (no license; studied for behavior only, zero code copied)
- **NotionMe/Mod-manager** (no license; studied for behavior only, zero code copied)

## Third-Party

- RAR archives are read by calling the system `bsdtar` (libarchive, BSD license) as an external program. No RAR code is distributed with the app.
- If `bsdtar` cannot read a RAR archive, the app falls back to a 7-Zip installed by the user, also called as an external program and not distributed with the app.
