---
"@gh-symphony/cli": patch
---

Keep the orchestrator token and worker-only Symphony variables out of Codex, Claude and custom agent environments, including resumed turns and custom environment inheritance. Update existing `/gh-project` and `/push` skills to use the worker socket for authenticated requests (#1184).
