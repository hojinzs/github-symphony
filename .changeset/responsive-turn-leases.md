---
"@gh-symphony/cli": patch
---

Allow workers to start while another workspace hook runs. Retry turn lease timeouts and connection failures without spending the issue's failure budget when the first lease remains unreachable (#1116).
