---
"@gh-symphony/cli": patch
---

Cap GitHub Retry-After delays at one hour so malformed headers cannot stall tracker retries for years. The tracker still honors a later primary rate limit reset (#1149).
