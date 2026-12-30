# TinyASR

Reconnaissance de la parole de Telegram, licence Apache-2.0 (voir `LICENSE`). Les deux modules WebAssembly sont repris tels quels de https://github.com/dkaraush/tinyasr, dossier `web/`, version `c2e03f26442ab2e4b9e14c3919a85eede2f86d84` du 29 décembre 2026. Leur code source est dans ce même dépôt (`src/` et `web/wasm/`), et `web/build.sh` les reconstruit.

- `tinyasr-mt-relaxed.wasm` : sur plusieurs cœurs.
- `tinyasr-relaxed.wasm` : sur un seul cœur, si les autres ne sont pas disponibles.

Les modèles de langue (32 à 40 Mo par groupe de langues) sont téléchargés à la première écoute depuis https://huggingface.co/TelegramMessenger/TinyASR, version `0b8ad96c026b90e3d47e20fa2b3d7b0c87a68239`, licence Apache-2.0. La détection de la parole est Silero VAD (MIT).
