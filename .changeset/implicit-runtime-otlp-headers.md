---
"@gh-symphony/cli": patch
---

The orchestrator and `doctor` now reject previously accepted workflows whose OTLP headers reference implicit sign-in variables of the default runtime or any declared profile, even when export is disabled. Use a separate exporter variable for the reported header field (#1223).
