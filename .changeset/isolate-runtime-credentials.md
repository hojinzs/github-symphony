---
"@gh-symphony/cli": patch
---

Isolate agent credentials across runtime profiles (#1179). Claude no longer inherits OpenAI variables or keys declared by other profiles by default. Custom commands also filter other runtimes’ keys in compatibility mode. If your workflow relied on an inherited key, set the selected Claude or custom profile’s `auth.env` to that variable name, such as `OPENAI_API_KEY`.
