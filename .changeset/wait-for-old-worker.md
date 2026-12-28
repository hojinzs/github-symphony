---
"@gh-symphony/cli": patch
---

Wait for the previous worker to exit before reusing its workspace or runtime slot. Show the wait in `project status` and stop verified workers that outlive the shutdown grace period (#1220).
