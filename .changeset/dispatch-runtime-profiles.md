---
"@gh-symphony/cli": patch
---

Select the configured runtime profile and model from the current issue state on dispatch and retry. Workers keep that profile for the run and report a startup error if it disappears before launch (#1103).
