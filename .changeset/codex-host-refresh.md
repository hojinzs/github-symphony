---
"@gh-symphony/cli": patch
---

Inherit the daemon's `CODEX_HOME` unless a project overrides it. Refresh expiring Codex logins once on the host and keep refresh tokens out of worker homes (#1113).
