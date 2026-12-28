---
"@gh-symphony/cli": patch
---

Isolate agent credentials across runtime profiles (#1179). Claude drops OpenAI variables and other runtimes’ declared keys, including the default runtime’s key, while retaining Claude provider sign-in. Custom commands in compatibility mode filter other profiles’ declared keys and configured providers’ credentials. Standalone custom inheritance is unchanged.

Adding a Claude profile removes these variables from custom commands that use `inherit_environment: true`, even when Claude is never selected.

- AWS Bedrock uses `AWS_BEARER_TOKEN_BEDROCK`, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `AWS_SESSION_TOKEN`, `AWS_PROFILE` and `AWS_SHARED_CREDENTIALS_FILE`.
- Google Vertex AI uses `GOOGLE_APPLICATION_CREDENTIALS`.
- Azure Foundry uses `ANTHROPIC_FOUNDRY_API_KEY`, `AZURE_CLIENT_ID`, `AZURE_TENANT_ID`, `AZURE_CLIENT_SECRET` and `AZURE_FEDERATED_TOKEN_FILE`.

If you relied on a filtered key, set the selected Claude or custom profile’s `auth.env` to one variable name, such as `OPENAI_API_KEY`. It accepts only one name. Undeclared secrets can still pass through.
