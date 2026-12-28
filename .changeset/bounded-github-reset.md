---
"@gh-symphony/cli": patch
---

Limit GitHub primary reset waits to 65 minutes, fall back to polling for invalid reset dates, and shorten excessive saved quota waits after restart without consuming failure retries (#1174).
