---
"@gh-symphony/cli": patch
---

Resume queued retries interrupted by a daemon restart without counting an extra failure. This also recovers retries left stuck by earlier versions (#1183).
