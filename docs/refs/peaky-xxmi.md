# Referências: PeakyModManager_v3 e XXMI-Launcher

## 1. Parsing 3DMigoto e Sync de Toggles (`Tian-W001/PeakyModManager_v3`)

Peaky trata `.ini` de 3DMigoto como linguagem com ordem, chaves duplicadas, fluxo de controle (`if`/`elif`/`else`/`endif`) e prefixos de fase (`pre`/`post`), não como INI chave-valor comum (`docs/three-dmigoto-ini-parser.md:6-11,50-59`).

- **Parser em duas camadas (`src/shared/threeDMigoto/parser.ts`):**
  - `parseThreeDMigotoIni` (`parser.ts:550-553`) gera uma CST linha a linha preservando BOM, quebras de linha, indentação, comentários `;` e sintaxe desconhecida.
  - Seções são classificadas como `command-list` ou `regular`: `COMMAND_LIST_PREFIXES` inclui `textureoverride` e `shaderoverride` (`parser.ts:20-26`), e `COMMAND_LIST_EXACT` inclui `constants` (`parser.ts:30-34`). Subseções `.Pattern`/`.InsertDeclarations`/`.Replace` de `ShaderRegex` viram `regular` (`parser.ts:117-118`).
- **Sync de toggles (`src/main/domain/iniSync.ts`):**
  - `getModToggleControls` (`iniSync.ts:274-340`) lê todos os `.ini` do mod, faz parse com `threeDMigotoParser.parse(source)` (`iniSync.ts:318`) e coleta `getAllPersistConstants()` + `getKeyBindingOf(constant)` (`iniSync.ts:326-327`).
  - `syncToggles` (`iniSync.ts:504-630`) lê `d3dx_user.ini` e chama `extractRuntimeStates` (`iniSync.ts:170-206`), que casa linhas `$\mods\<modName>\<arquivo.ini>\<variavel> = <valor>` (`iniSync.ts:172-182`).
  - As alterações são aplicadas por arquivo sob `withFileLock` (`iniSync.ts:72-75,452`), usando edições pontuais de valor (`replaceThreeDMigotoPropertyValue` / `createThreeDMigotoPropertyValueEdit`) sem reserializar o arquivo inteiro, e gravadas com `safelyReplaceSource` (`iniSync.ts:255-262,626`), que aborta se o arquivo mudou no disco entre leitura e escrita.

## 2. Descoberta e Autofill de `preview.*` (`Tian-W001/PeakyModManager_v3`)

Em `src/main/domain/modInfo.ts:44-74`, `autofillModInfo` lista os arquivos da raiz do mod (`deps.readdir(modPath)`, linha 51) e filtra extensões `.jpg`, `.png`, `.gif`, `.webp`, `.jpeg` (linhas 62-63). Se houver imagens, prioriza qualquer arquivo cujo nome base (case-insensitive) seja `preview` (`path.parse(file).name.toLowerCase() === "preview"`, linha 66); caso contrário, usa a primeira imagem encontrada (`imageFiles[0]`, linha 67) para preencher `coverImage`.

## 3. `DISABLED*` e `IniValidator` (`SpectrumQT/XXMI-Launcher`)

- **Padrão `DISABLED*`:** `model_importer.py:571,579` passa `exclude_patterns=exclude_patterns.values() or ['DISABLED*']` (lido de `d3dx.ini` `exclude_recursive`, `mod_manager.py:432`). `IniValidator.should_exclude` (`mod_manager.py:266-267`) ignora qualquer caminho cujo componente case com `DISABLED*`.
- **Desativação por rename:** `Mod.disable` (`mod_manager.py:336-346`) renomeia a pasta do mod ou o `.ini` individual para `DISABLED_<nome>` (usando `get_free_path` para evitar colisão).
- **O que `IniValidator` checa (`mod_manager.py:27-30,100-211,364-538`):**
  - `UnwantedFile`: arquivos conhecidos indesejados (ex. `3dvision2sbs.ini`, `help.ini`, `mouse.ini`, `upscale.ini` em `ShaderFixes`, `mod_manager.py:375`) são renomeados para `DISABLED_*`.
  - `RogueIni`: `.ini` fora de estrutura válida de mod (gera notificação `show_rogue_ini_notification`, `mod_manager.py:540`).
  - `UnwantedTrigger`: `CheckTextureOverride` em slots problemáticos (ex. `ib` no `EFMI`, `mod_manager.py:434-435`), com opção de editar linhas ou desativar o mod (`show_global_trigger_notification`, `mod_manager.py:513,577`).
  - Usa `IniValidatorCache` (`mod_manager.py:53-96`) por `mtime` para não reescanear `.ini` inalterados.

## O que adotar

1. **CST lossless + edição pontual:** nunca usar parser INI genérico que reserializa o arquivo; preservar comentários, ordem e chaves duplicadas, alterando apenas o span do valor alvo.
2. **Sync seguro com `d3dx_user.ini`:** extrair `$\mods\<mod>\<ini>\<var>` com lock por arquivo e checagem de conflito antes de gravar (`safelyReplaceSource`).
3. **Autofill de capa simples:** buscar `preview.*` primeiro e cair para a primeira imagem da raiz do mod.
4. **Convenção `DISABLED_` / `DISABLED*`:** respeitar `exclude_recursive` (`DISABLED*`) ao escanear e desativar mods/INIs por prefixo `DISABLED_`, evitando colisões de nome.
