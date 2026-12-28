---
"@gh-symphony/cli": patch
---

Fail `doctor` and warn in `workflow validate` when a runtime profile lacks a binary or required credential. Validation reads the `.env` beside the workflow. Warn about ignored mappings and limits and show each active state's profile, model and concurrency limit with `repo explain` (#1108).
