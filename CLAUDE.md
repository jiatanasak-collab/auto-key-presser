# Notes for Claude

- Installed copies update only when `extension/manifest.json` `version` changes. Bump it (semver) in every commit that changes anything under `extension/`.
- The updater pulls from `main` of this repo; changes reach users within ~1 hour after they are on `main`.
- `updater/*.bat` and `*.vbs` must keep CRLF line endings; PowerShell scripts must stay ASCII-only (Windows PowerShell 5.1 misreads UTF-8 without BOM).
- User-facing text in the extension and README is Thai.
