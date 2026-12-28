---
"@gh-symphony/cli": patch
---

End a run cleanly with `runtime_profile_changed` when an active issue moves to a different runtime profile, even if only the model changes. The continuation starts a fresh session on the current profile (#1106).
