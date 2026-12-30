---
"@gh-symphony/cli": patch
---

Workflow validation now rejects empty `runtime.auth.env` lists, case-insensitive duplicates, and names containing whitespace, control characters or `=`. Omit the field to declare no extra keys (#1243).
