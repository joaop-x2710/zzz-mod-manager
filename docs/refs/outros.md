# Referências Secundárias: UX de Presets, Drag-and-Drop e Categorias

## 1. NotionMe/Mod-manager (sem licença: apenas comportamento/UX)

- **Presets / batch toggling:** Não implementa presets nomeados. O controle é individual por mod em `mod_manager_flutter/lib/screens/components/mod_card_widget.dart`, apoiado por filtros rápidos (`favorites`, `all`) em `mod_manager_flutter/lib/screens/mods_screen.dart`.
- **Drag-and-drop / importação:** `mod_manager_flutter/lib/screens/mods_screen.dart` envolve a tela principal com `DropTarget` (`desktop_drop`), aceitando arquivos/pastas soltos na janela para importar mods via `mod_manager_flutter/lib/services/archive_service.dart` e `mod_manager_flutter/lib/services/mod_manager_service.dart`.
- **Categorias e desconhecidos:** Usa uma lista fixa de personagens em `mod_manager_flutter/lib/utils/zzz_characters.dart` e mapeia `modId -> characterId` via `mod_manager_flutter/lib/services/config_service.dart`. Mods sem correspondência caem em `'unknown'`, permitindo atribuição manual de tag pelo usuário.

## 2. XiaoLinXiaoZhu/Mods-Manager-for-3Dmigoto (GPLv3)

- **Presets / batch toggling:** Suporta presets completos em `presets/*.json` gerenciados por `renderer.js` (`preset-container`, `add-preset-dialog`, `savePreset`), com opção de autoaplicar alterações ao alternar mods.
- **Drag-and-drop / importação:** `renderer.js` (`handleDropEvent`) diferencia o alvo e o tipo do arquivo solto:
  - Pasta solta (`handleFolderDrop`): importa o mod.
  - `.zip` solto (`handleZipDrop`): extrai e importa.
  - Imagem solta sobre um `modItem` (`handleImageDrop`): define a capa (`preview.png`) diretamente naquele card.
- **Categorias e desconhecidos:** Filtra por personagem (`modFilterCharacter`, padrão `'All'`) em `renderer.js`, com filtro dedicado `'Unknown'` e modal `unknown-mod-dialog` acionado quando um mod importado não tem personagem identificado.

## O que adotar

- **Presets nomeados com auto-save opcional:** Modelo de `XiaoLinXiaoZhu/Mods-Manager-for-3Dmigoto` (`presets/*.json` + `renderer.js`) para alternar conjuntos inteiros de mods em um clique.
- **Drop contextual no card vs. janela:** Soltar imagem sobre um card atualiza `preview.*` daquele mod; soltar pasta ou arquivo compactado na janela importa o mod.
- **Categoria `Unknown` + prompt de atribuição:** Combinar fallback `'unknown'` com filtro dedicado e modal rápido de categorização após importação.
