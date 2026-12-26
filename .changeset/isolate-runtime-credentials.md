---
"@gh-symphony/cli": patch
---

Isolate agent credentials across runtime profiles (#1179). Claude drops OpenAI variables and other runtimes’ declared keys, including the default runtime’s key, while retaining Claude provider sign-in. Custom commands in compatibility mode filter other profiles’ declared keys and configured providers’ credentials. Standalone custom inheritance is unchanged. If you relied on a filtered key, set the selected Claude or custom profile’s `auth.env` to one variable name, such as `OPENAI_API_KEY`. It accepts only one name. Undeclared secrets can still pass through.
