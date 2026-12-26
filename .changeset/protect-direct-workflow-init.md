---
"@gh-symphony/cli": patch
---

Preserve customized workflows during `workflow init`. Non-interactive runs exit with code 1 when replacement is needed, and interactive runs ask before replacing a file with No as the default (#1159).
