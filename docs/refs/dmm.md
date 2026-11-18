# Deadlock Mod Manager (DMM) - Referencia de Protocolo e Download

Analise de comportamento e protocolos do repositorio `deadlock-mod-manager/deadlock-mod-manager`.

## 1. `Core/Item/Data` (GameBanana Legacy API)

- **Endpoint e query**: `Core/Item/Data` no host legado (`https://api.gamebanana.com/`), nunca em `apiv11` (`client.rs:12`, `437-447`).
- **Parametros de query**: para cada item, envia triplas pareadas por indice: `itemtype[]`, `itemid[]` e `fields[]` (lista separada por virgula) (`client.rs:414-447`). Ha limite de URL (`MAX_BULK_URL_BYTES`) e de lote (`max_items`) (`client.rs:426-453`).
- **Campos de update (`UPDATE_FIELDS`)**: `Url().sProfileUrl()`, `mdate` e `Files().aFiles()` (`client.rs:35`).
- **Campos de catalogo (`BULK_FIELDS`)**: `name`, `downloads`, `Category().name`, `RootCategory().name`, `description`, `text`, `Files().aFiles()` (`client.rs:26-34`).
- **Formato de resposta**: array JSON posicional alinhado aos indices da requisicao, onde `Files().aFiles()` retorna objetos de arquivo (ex.: `_idRow`, `_sFile`, `_nFilesize`) (`mod.rs:850`).

## 2. Matching por Nome-Base em Substituicao de Arquivo

- Quando um upload com mesmo nome e substituido no GameBanana, a plataforma anexa um sufixo aleatorio `_xxxxx` antes da extensao (`mod.rs:381-383`).
- A funcao `upload_base_name` normaliza o nome para minusculas, separa em `(stem, extension)` no ultimo ponto e, se `stem` terminar em `_` seguido de exatamente 5 caracteres hexadecimais ASCII, remove o sufixo `_xxxxx`, retornando `base.extension` (`mod.rs:384-395`).
- Na checagem de atualizacao, arquivos selecionados ausentes sao comparados contra os novos arquivos usando esse nome-base (`mod.rs:355-377`).

## 3. Retomada com `.partial` e `.partial.meta`

- **Arquivos de staging**: o download grava em `<destino>.partial` acompanhado de metadados em `.partial.meta` (`downloader.rs:232-238`, `338`).
- **Validacao na retomada**: se `etag` e `last_modified` estiverem ambos ausentes no `.partial.meta`, a retomada e descartada (`downloader.rs:466`).
- **Checagem de resposta**: ao retomar, compara o `ETag` da resposta com o salvo. Se `ETag` divergir, a retomada e aceita apenas se `Last-Modified` ainda coincidir; caso contrario, reinicia do zero (`downloader.rs:582-593`).
- **Backoff de reconexao**: ate `MAX_RECONNECTS = 3` tentativas para falhas transitorias ou erros de leitura de chunk, com backoff exponencial `1 << (reconnects - 1)` segundos (1s, 2s, 4s) (`downloader.rs:21`, `513-517`, `701-717`).

## 4. `TransferBudget` e Download Segmentado

- **Limites do `TransferBudget`**: teto global de `GLOBAL_LIMIT = 8` transferencias simultaneas e teto por origem de `ORIGIN_LIMIT = 4` (`budget.rs:13-15`, `33`).
- **Threshold segmentado**: `MIN_SEGMENTED_SIZE = 8 MiB` (`8 * 1024 * 1024` bytes); arquivos menores usam stream unico (`segmented.rs:31-33`).
- **Protocolo segmentado**: divide em 4 requisicoes `Range` simultaneas (`SEGMENT_COUNT`). O primeiro segmento atua como probe (descobre suporte a `Range`, destino final de redirects e versao do arquivo); os demais usam o mesmo no (`segmented.rs:1-7`, `18`). Envia headers `Range`, `If-Range`, `ETag`, `Last-Modified` e `Accept-Encoding` (`segmented.rs:21`).

## 5. Ordenacao de Fontes (`Default` vs `Automatic` e `LateSources`)

- **`download_from_sources`**: tenta cada URL conhecida em sequencia (`sources.rs:61-80`).
- **`LateSources`**: closure assincrona avaliada somente apos a ultima URL conhecida falhar com erro recuperavel (`Network`, `DownloadFailed`, `DownloadSourceBusy`, `DownloadStalled`); as URLs retornadas sao anexadas ao fim da fila (`sources.rs:10-14`, `57-90`).
- Ao trocar de fonte, o `.partial` da tentativa anterior e removido; se a ultima fonte falhar, o `.partial` e preservado (`sources.rs:59-60`).
- A resolucao de `LateSources` e reexecutada a cada ciclo (nao reutiliza lista antiga apos pausa) e interrompe imediatamente em cancelamento ou pausa (`sources.rs:11-12`, `33-54`).

## O que adotar

- **Adotar**: `Core/Item/Data` em lote com `mdate` + `Files().aFiles()` para checagem barata de updates; normalizacao de sufixo `_xxxxx` (5 hex) para detectar substituicao de arquivo; validacao `.partial` + `.partial.meta` via `ETag`/`Last-Modified` e backoff exponencial (3 tentativas); `TransferBudget` (global 8, por origem 4); download segmentado (4 segmentos >= 8 MiB com probe no segmento 0); `LateSources` sob demanda em falhas de rede.
- **Evitar**: acoplar a logica de catalogo ao host legado sem fallback caso o GameBanana deprecie `Core/Item/Data`.
