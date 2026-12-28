---
"@gh-symphony/cli": patch
---

Preserve the attempt and failure count across a graceful `project stop`, including retries interrupted during `before_run`. Independent worker failures still count (#1188).
