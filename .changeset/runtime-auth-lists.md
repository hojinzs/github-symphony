---
"@gh-symphony/cli": patch
---

Accept one name or a list in runtime `auth.env`, check every custom credential, and show withheld provider and profile variables by name only in `doctor` (#1217).
Before project registration, `doctor` reads credentials from `.env` beside the workflow. Workflow validation now rejects an empty string in `auth.env`. Omit the setting if no credential is needed.
