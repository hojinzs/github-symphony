---
"@gh-symphony/cli": patch
---

Wait for the previous worker to exit before reusing its workspace or runtime slot. Show the wait in `project status` and stop lingering agents after the grace period, even if the worker died first. Verify the worker or a surviving group member before sending SIGKILL (#1220).
