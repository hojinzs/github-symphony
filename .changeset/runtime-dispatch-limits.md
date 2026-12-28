---
"@gh-symphony/cli": patch
---

Enforce per-runtime concurrency limits for new work and retries. Issues wait for their selected runtime without consuming retry attempts or failure budget (#1104).
