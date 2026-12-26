---
"@gh-symphony/cli": patch
---

Recover a lost project.json with `doctor --fix` without replacing WORKFLOW.md. Doctor reports invalid workflows for manual repair. Setup asks before replacement, and `setup --non-interactive` exits with status 1 if the workflow exists (#1150).
