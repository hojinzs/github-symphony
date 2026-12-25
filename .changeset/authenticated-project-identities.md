---
"@gh-symphony/cli": patch
---

Allocate registered management-agent project identities through the authenticated fleet API using the current session, so default installed CLI agents can publish prepared folders without fixture UUID maps (#1061). Preserve canonical local allowlists and reject foreign, revoked and obsolete sessions.
