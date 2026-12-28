---
"@gh-symphony/cli": patch
---

Reject OTLP exporter references that reuse a named runtime profile's credential variable in the orchestrator and `doctor`, even when the profile is unselected (#1181).
