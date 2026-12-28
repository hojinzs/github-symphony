---
"@gh-symphony/cli": patch
---

An existing `GH_SYMPHONY_HTTP_TOKEN` in the managed project's `.env` now authenticates the operator API on restart unless overridden by the process environment. Workers and agents no longer inherit it. Claude version checks retain Volta and asdf paths while excluding profile credentials (#1221).
