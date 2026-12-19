# Notes for Claude

- Two extensions: `extension/` (SealClick, formerly Auto Key Presser; install folder and updater task keep the old AutoKeyPresser name) and `refine/` (Auto Refine). Installed copies update only when that folder's `manifest.json` `version` changes. Bump it (semver) in every commit that changes anything in that folder.
- `updater/update.ps1` lists the folders in `$Packages`; add new extension folders there.
- The updater pulls from `main` of this repo; changes reach users within ~1 hour after they are on `main`.
- `updater/*.bat` and `*.vbs` must keep CRLF line endings; PowerShell scripts must stay ASCII-only (Windows PowerShell 5.1 misreads UTF-8 without BOM).
- User-facing text in the extension and README is Thai.
