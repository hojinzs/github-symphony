# @gh-symphony/cli

## 3.0.5

### Patch Changes

- [#1262](https://github.com/hojinzs/github-symphony/pull/1262) [`9c624fb`](https://github.com/hojinzs/github-symphony/commit/9c624fb7c1176856d14819f426a0a92603f07f3b) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Declare a favicon for the `project start --web` dashboard so Chrome no longer requests a missing `/favicon.ico` ([#1259](https://github.com/hojinzs/github-symphony/issues/1259)).

- [#1263](https://github.com/hojinzs/github-symphony/pull/1263) [`d7600e8`](https://github.com/hojinzs/github-symphony/commit/d7600e852774a78af5b69e38852141a13c2b047f) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Keep an older local stop from overriding a newer agent CLI or control plane start when clocks differ ([#1261](https://github.com/hojinzs/github-symphony/issues/1261)).

- [#1257](https://github.com/hojinzs/github-symphony/pull/1257) [`0b01c0c`](https://github.com/hojinzs/github-symphony/commit/0b01c0c2c5e6fb086dff80b3d46f91722a129361) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Upgrade the agent registry to v2 with supervision disabled by default. Supervised projects now remember local starts and stops, including actions taken while the agent was offline ([#1069](https://github.com/hojinzs/github-symphony/issues/1069)).

- [#1260](https://github.com/hojinzs/github-symphony/pull/1260) [`78125d2`](https://github.com/hojinzs/github-symphony/commit/78125d2b5266e78c1c6bd264b3ffaa2df94a37c9) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Include the browser dashboard in the published CLI and report missing dashboard files when starting a project with `--web` ([#1258](https://github.com/hojinzs/github-symphony/issues/1258)).

- [#1255](https://github.com/hojinzs/github-symphony/pull/1255) [`ce1fb50`](https://github.com/hojinzs/github-symphony/commit/ce1fb5054512739a2b6359ff9e73db8c37b76f76) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Preserve command origin across management agent restarts and reject unsupported autostart commands before execution ([#1068](https://github.com/hojinzs/github-symphony/issues/1068)).

## 3.0.4

### Patch Changes

- [#1201](https://github.com/hojinzs/github-symphony/pull/1201) [`1142967`](https://github.com/hojinzs/github-symphony/commit/114296779e2103364a5aede406b77d96b2f058d4) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Limit GitHub primary reset waits to 65 minutes, fall back to polling for invalid reset dates, and shorten excessive saved quota waits after restart without consuming failure retries ([#1174](https://github.com/hojinzs/github-symphony/issues/1174)).

- [#1237](https://github.com/hojinzs/github-symphony/pull/1237) [`a8048c0`](https://github.com/hojinzs/github-symphony/commit/a8048c0191c962a62be56e9451c25e064331c09e) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Support custom mise directories and the asdf Claude version during Claude preflight. Report a failing shim’s exit status and redacted error message ([#1236](https://github.com/hojinzs/github-symphony/issues/1236)).

- [#1238](https://github.com/hojinzs/github-symphony/pull/1238) [`50637a5`](https://github.com/hojinzs/github-symphony/commit/50637a5c34e0a582682ee780b5b4c67e94833f22) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Keep daemon credentials out of Git filters when checking agent workspaces for unpublished changes ([#1234](https://github.com/hojinzs/github-symphony/issues/1234)).

- [#1226](https://github.com/hojinzs/github-symphony/pull/1226) [`85d4b88`](https://github.com/hojinzs/github-symphony/commit/85d4b88c5803edae3fe03120478e56aff579dd9a) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Keep selected runtime credentials isolated when preparing custom and Claude child environments. Workflows still accept one `auth.env` name ([#1216](https://github.com/hojinzs/github-symphony/issues/1216)).

- [#1251](https://github.com/hojinzs/github-symphony/pull/1251) [`1002d3d`](https://github.com/hojinzs/github-symphony/commit/1002d3ddf0f94f1543811350bd05af0a1b4d9e1a) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Show the issue and reason for deferred workspace cleanup or recovery in project status. Wait one minute before retrying a failed Git inspection of the same checkout ([#1232](https://github.com/hojinzs/github-symphony/issues/1232)).

- [#1175](https://github.com/hojinzs/github-symphony/pull/1175) [`4b75543`](https://github.com/hojinzs/github-symphony/commit/4b75543ccc80c50036a0c6f1077a3a139e51a429) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Select the configured runtime profile and model from the current issue state on dispatch and retry. Workers keep that profile for the run and report a startup error if it disappears before launch ([#1103](https://github.com/hojinzs/github-symphony/issues/1103)).

  Stop project daemons before installing this upgrade and start them again afterward. Older daemons omit the profile ID required by new workers, even for workflows without profiles. Each retry now emits a `run-dispatched` event.

- [#1204](https://github.com/hojinzs/github-symphony/pull/1204) [`209de76`](https://github.com/hojinzs/github-symphony/commit/209de76d18059ba52dec71dfe47049ff5661b94e) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Count only managed projects with published observations in the current fleet inventory, limit command recovery during agent polls to the polling environment, and identify the unsafe data directory in startup errors ([#1092](https://github.com/hojinzs/github-symphony/issues/1092)).

- [#1173](https://github.com/hojinzs/github-symphony/pull/1173) [`621d45a`](https://github.com/hojinzs/github-symphony/commit/621d45aaa740a8d2f25c14d9e2911413cfce0b32) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Cap GitHub Retry-After delays at one hour so malformed headers cannot stall tracker retries for years. The tracker still honors a later primary rate limit reset ([#1149](https://github.com/hojinzs/github-symphony/issues/1149)).

- [#1206](https://github.com/hojinzs/github-symphony/pull/1206) [`70e554a`](https://github.com/hojinzs/github-symphony/commit/70e554adb71bd363685c3ab84c90c40a957f5f48) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Preserve the attempt and failure count across a graceful `project stop`, including retries interrupted during `before_run`. Independent worker failures still count ([#1188](https://github.com/hojinzs/github-symphony/issues/1188)).

- [#1213](https://github.com/hojinzs/github-symphony/pull/1213) [`c319edd`](https://github.com/hojinzs/github-symphony/commit/c319edd48ded70a0062083925ee2e05112c65397) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Fail worker startup if the selected runtime profile's kind or model changes after dispatch, preserving the original run metadata ([#1180](https://github.com/hojinzs/github-symphony/issues/1180)).

- [#1227](https://github.com/hojinzs/github-symphony/pull/1227) [`82e73ef`](https://github.com/hojinzs/github-symphony/commit/82e73ef36145d1446ad8bc0f4e2831e0d8ac3e3f) Thanks [@moncher-dev](https://github.com/moncher-dev)! - The orchestrator and `doctor` now reject previously accepted workflows whose OTLP headers reference implicit sign-in variables of the default runtime or any declared profile, even when export is disabled. Use a separate exporter variable for the reported header field ([#1223](https://github.com/hojinzs/github-symphony/issues/1223)).

- [#1182](https://github.com/hojinzs/github-symphony/pull/1182) [`f6d0a27`](https://github.com/hojinzs/github-symphony/commit/f6d0a274b543809a432c6f36416711f9e7d2d577) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Isolate agent credentials across runtime profiles ([#1179](https://github.com/hojinzs/github-symphony/issues/1179)). Claude drops OpenAI variables and other runtimes’ declared keys, including the default runtime’s key, while retaining Claude provider sign-in. Custom commands in compatibility mode filter other profiles’ declared keys and configured providers’ credentials. Standalone custom inheritance is unchanged.

  Adding a Claude profile removes these variables from custom commands that use `inherit_environment: true`, even when Claude is never selected.
  - AWS Bedrock uses `AWS_BEARER_TOKEN_BEDROCK`, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `AWS_SESSION_TOKEN`, `AWS_PROFILE` and `AWS_SHARED_CREDENTIALS_FILE`.
  - Google Vertex AI uses `GOOGLE_APPLICATION_CREDENTIALS`.
  - Azure Foundry uses `ANTHROPIC_FOUNDRY_API_KEY`, `AZURE_CLIENT_ID`, `AZURE_TENANT_ID`, `AZURE_CLIENT_SECRET` and `AZURE_FEDERATED_TOKEN_FILE`.

  If you relied on a filtered key, set the selected Claude or custom profile’s `auth.env` to one variable name, such as `OPENAI_API_KEY`. It accepts only one name. Undeclared secrets can still pass through.

- [#1200](https://github.com/hojinzs/github-symphony/pull/1200) [`3bf9ead`](https://github.com/hojinzs/github-symphony/commit/3bf9ead1f65b286f5f5121637bd0d2e0ed747732) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Generated Land instructions now wait for required checks that have yet to appear on the PR head. A merge refusal identifying missing checks uses the same five-minute registration deadline ([#1191](https://github.com/hojinzs/github-symphony/issues/1191)).

- [#1195](https://github.com/hojinzs/github-symphony/pull/1195) [`089cee4`](https://github.com/hojinzs/github-symphony/commit/089cee448463a7f76878c70f59a8561eee5bf27f) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Preserve tracked skills and keep injected files out of Git staging when Codex or Claude skills directories are symlinks. Stop injection if Git cannot check whether a skill is tracked ([#1177](https://github.com/hojinzs/github-symphony/issues/1177)).

- [#1176](https://github.com/hojinzs/github-symphony/pull/1176) [`0931d4f`](https://github.com/hojinzs/github-symphony/commit/0931d4f8a9add229567d7f1255c4715b56a4a66f) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Prepare skills for both Codex and Claude in shared issue workspaces when a workflow uses both runtime kinds. Git ignores injected skills in both directories so switching runtimes keeps the workspace clean ([#1105](https://github.com/hojinzs/github-symphony/issues/1105)).

- [#1214](https://github.com/hojinzs/github-symphony/pull/1214) [`bf95971`](https://github.com/hojinzs/github-symphony/commit/bf959718ca79d95da9497cbcfa49bb27b6ed275b) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Reject OTLP exporter references that reuse a named runtime profile's credential variable in the orchestrator and `doctor`, even when the profile is unselected ([#1181](https://github.com/hojinzs/github-symphony/issues/1181)).

- [#1225](https://github.com/hojinzs/github-symphony/pull/1225) [`002b761`](https://github.com/hojinzs/github-symphony/commit/002b761e585c1f5e550613630b93d3846e915316) Thanks [@moncher-dev](https://github.com/moncher-dev)! - An existing `GH_SYMPHONY_HTTP_TOKEN` in the managed project's `.env` now authenticates the operator API on restart unless overridden by the process environment. Workers and agents no longer inherit it. Claude version checks retain Volta and asdf paths while excluding profile credentials ([#1221](https://github.com/hojinzs/github-symphony/issues/1221)).

- [#1194](https://github.com/hojinzs/github-symphony/pull/1194) [`1ab4fcf`](https://github.com/hojinzs/github-symphony/commit/1ab4fcfccc3b1e39bd6dca038161a2a5bf9b7cf3) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Clear stale tracker errors when runs complete while retaining failed publication results. Keep workspaces with unpublished files safe when older run snapshots are saved ([#1178](https://github.com/hojinzs/github-symphony/issues/1178)).

- [#1240](https://github.com/hojinzs/github-symphony/pull/1240) [`e0aa3a8`](https://github.com/hojinzs/github-symphony/commit/e0aa3a895d68f338c1e847f6997a78524ed0164c) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Preserve complete file names in interrupted-run recovery prompts, including unstaged changes, spaces, and non-ASCII characters. Renamed files appear under their new paths ([#1235](https://github.com/hojinzs/github-symphony/issues/1235)).

- [#1172](https://github.com/hojinzs/github-symphony/pull/1172) [`907310a`](https://github.com/hojinzs/github-symphony/commit/907310a4636c582aa110d58f8bb39e8873a8e81a) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Keep the latest tracker error, event, and item ID visible when an older run snapshot is saved. Later lifecycle failures still take precedence ([#1151](https://github.com/hojinzs/github-symphony/issues/1151)).

- [#1249](https://github.com/hojinzs/github-symphony/pull/1249) [`c368435`](https://github.com/hojinzs/github-symphony/commit/c3684359644b65bbb1e84476c614f27a4006dae5) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Keep source snippets from mise parse and template errors out of Claude preflight messages in worker logs, `doctor` and `workflow init` ([#1248](https://github.com/hojinzs/github-symphony/issues/1248)).

- [#1246](https://github.com/hojinzs/github-symphony/pull/1246) [`43be4ae`](https://github.com/hojinzs/github-symphony/commit/43be4ae42ee6a3e00e113a8775b84eda43fda60c) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Resume eligible issues when only zombies remain in the old worker group. `project status` now shows the process group, workspace and command to stop the group ([#1244](https://github.com/hojinzs/github-symphony/issues/1244)).

- [#1207](https://github.com/hojinzs/github-symphony/pull/1207) [`34d57b0`](https://github.com/hojinzs/github-symphony/commit/34d57b035f32f2a18e0ef8b91150387684af3501) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Release slots held by exhausted retries after a daemon restart and exclude downtime before worker launch from execution time ([#1189](https://github.com/hojinzs/github-symphony/issues/1189)).

- [#1231](https://github.com/hojinzs/github-symphony/pull/1231) [`87cbc55`](https://github.com/hojinzs/github-symphony/commit/87cbc559662e82f8528a8bb6f5efd8d39dcc8994) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Release slots left occupied by interrupted first runs or cancellations when the daemon restarts. Eligible issues resume automatically, including those stuck since 3.0.3 ([#1208](https://github.com/hojinzs/github-symphony/issues/1208)).

- [#1185](https://github.com/hojinzs/github-symphony/pull/1185) [`90bade7`](https://github.com/hojinzs/github-symphony/commit/90bade7ee795608df7459777e684d141308748cc) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Resume queued retries interrupted by a daemon restart without counting an extra failure. This also recovers retries left stuck by earlier versions ([#1183](https://github.com/hojinzs/github-symphony/issues/1183)).

- [#1245](https://github.com/hojinzs/github-symphony/pull/1245) [`729c10b`](https://github.com/hojinzs/github-symphony/commit/729c10b2b923389d28d5fc4c4fea47689977b70f) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Release a completed run's slot on restart if the daemon stopped before saving the queue, so the next eligible issue can start ([#1242](https://github.com/hojinzs/github-symphony/issues/1242)).

- [#1219](https://github.com/hojinzs/github-symphony/pull/1219) [`a79ea9e`](https://github.com/hojinzs/github-symphony/commit/a79ea9ee22786fad6771304b0e086b49fcc777ca) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Reject reserved names such as `PATH` and `HOME` in `auth.env` and report the full default runtime or profile setting path before launch ([#1215](https://github.com/hojinzs/github-symphony/issues/1215)).

- [#1205](https://github.com/hojinzs/github-symphony/pull/1205) [`527429a`](https://github.com/hojinzs/github-symphony/commit/527429adf971ecb396cac81b3f5b8b32c7b017e6) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Keep the workspace across daemon restarts when a worker stops during its final push. A confirmed sync with a clean worktree allows cleanup again ([#1203](https://github.com/hojinzs/github-symphony/issues/1203)).

- [#1222](https://github.com/hojinzs/github-symphony/pull/1222) [`82640c1`](https://github.com/hojinzs/github-symphony/commit/82640c17d2c566ebb4e1a4c6c85fe7a8185fa2f4) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Keep unpublished commits and files when a worker stops before its final push and the daemon restarts with the issue already Done ([#1209](https://github.com/hojinzs/github-symphony/issues/1209)).

- [#1198](https://github.com/hojinzs/github-symphony/pull/1198) [`7f0bd77`](https://github.com/hojinzs/github-symphony/commit/7f0bd77a5e8d0b0da844e194f8d893803a60b568) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Keep the workspace and Git diagnostics when a run finishes after a failed push or with uncommitted files. A later clean publish allows cleanup ([#1196](https://github.com/hojinzs/github-symphony/issues/1196)).

- [#1239](https://github.com/hojinzs/github-symphony/pull/1239) [`584128f`](https://github.com/hojinzs/github-symphony/commit/584128fc7497db4d03634b6ce9ea2b4b3aa5e6fd) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Accept one name or a list in runtime `auth.env`, check every custom credential, and show withheld provider and profile variables by name only in `doctor` ([#1217](https://github.com/hojinzs/github-symphony/issues/1217)).
  Before project registration, `doctor` reads credentials from `.env` beside the workflow. Workflow validation now rejects an empty string in `auth.env`. Omit the setting if no credential is needed.

- [#1210](https://github.com/hojinzs/github-symphony/pull/1210) [`a14a599`](https://github.com/hojinzs/github-symphony/commit/a14a599e208d3d923592c05197c88bf4f2bfbcf6) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Enforce per-runtime concurrency limits for new work and retries. Issues wait for their selected runtime without consuming retry attempts or failure budget ([#1104](https://github.com/hojinzs/github-symphony/issues/1104)).

- [#1186](https://github.com/hojinzs/github-symphony/pull/1186) [`d452bd7`](https://github.com/hojinzs/github-symphony/commit/d452bd76094af6abb1d1d55dfbe70e841078db2a) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Fail `doctor` and warn in `workflow validate` when a runtime profile lacks a binary or required credential. Validation reads the `.env` beside the workflow. Warn about ignored mappings and limits and show each active state's profile, model and concurrency limit with `repo explain` ([#1108](https://github.com/hojinzs/github-symphony/issues/1108)).

- [#1229](https://github.com/hojinzs/github-symphony/pull/1229) [`da43b8d`](https://github.com/hojinzs/github-symphony/commit/da43b8d2b8ac17a7340b3bfc9a680efc58d05472) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Show runtime profiles, models, slot usage and capacity holds in project snapshots and the browser dashboard. Report token totals by model in status snapshots ([#1109](https://github.com/hojinzs/github-symphony/issues/1109)).

- [#1212](https://github.com/hojinzs/github-symphony/pull/1212) [`c1945c0`](https://github.com/hojinzs/github-symphony/commit/c1945c0c7040bb4ec9d4e123d6ed2f7a5d0ef330) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Use `runtime.profile`, `runtime.kind`, and `runtime.model` in WORKFLOW.md prompts and previews to tailor instructions to the runtime selected for the issue state ([#1107](https://github.com/hojinzs/github-symphony/issues/1107)).

- [#1228](https://github.com/hojinzs/github-symphony/pull/1228) [`7e3bace`](https://github.com/hojinzs/github-symphony/commit/7e3bacef17c7d9bf114d1324d2a32617a5c6ab98) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Suppress repeated runtime profile switches without workspace changes or commits across daemon restarts. Update the issue to resume ([#1224](https://github.com/hojinzs/github-symphony/issues/1224)).

- [#1250](https://github.com/hojinzs/github-symphony/pull/1250) [`045784b`](https://github.com/hojinzs/github-symphony/commit/045784b4e18c75914fe2399309df0d3ca9c58e8e) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Workflow validation now rejects empty `runtime.auth.env` lists, case-insensitive duplicates, and names containing whitespace, control characters or `=`. Omit the field to declare no extra keys ([#1243](https://github.com/hojinzs/github-symphony/issues/1243)).

- [#1202](https://github.com/hojinzs/github-symphony/pull/1202) [`007b805`](https://github.com/hojinzs/github-symphony/commit/007b805ce3360fd414279b128b8dec865dbe25d1) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Reject model names that start with a hyphen or contain control characters during workflow validation for both default and named runtimes ([#1171](https://github.com/hojinzs/github-symphony/issues/1171)).

- [#1199](https://github.com/hojinzs/github-symphony/pull/1199) [`bc703e1`](https://github.com/hojinzs/github-symphony/commit/bc703e136e8c1f4a667c4b03d7cd46ef55144e37) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Keep new skills and additions to tracked skills visible to Git while excluding injected skills and their manifest. Workspace preparation now replaces old directory-wide exclusions and rejects external links before creating folders ([#1197](https://github.com/hojinzs/github-symphony/issues/1197)).

- [#1230](https://github.com/hojinzs/github-symphony/pull/1230) [`72973f7`](https://github.com/hojinzs/github-symphony/commit/72973f75d45daa534e1982a644fd3331705fd831) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Wait for the previous worker to exit before reusing its workspace or runtime slot. Show the wait in `project status` and stop lingering agents after the grace period, even if the worker died first. Verify the worker or a surviving group member before sending SIGKILL ([#1220](https://github.com/hojinzs/github-symphony/issues/1220)).

- [#1218](https://github.com/hojinzs/github-symphony/pull/1218) [`3259de6`](https://github.com/hojinzs/github-symphony/commit/3259de67b97ea20b28bf207065ee945dda7e87bb) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Keep the orchestrator token and worker-only Symphony variables out of Codex, Claude and custom agent environments, including resumed turns and custom environment inheritance. Update existing `/gh-project` and `/push` skills to use the worker socket for authenticated requests ([#1184](https://github.com/hojinzs/github-symphony/issues/1184)).

- [#1211](https://github.com/hojinzs/github-symphony/pull/1211) [`49d69f6`](https://github.com/hojinzs/github-symphony/commit/49d69f61224dc2b5923b14a3e769428ba8e32062) Thanks [@moncher-dev](https://github.com/moncher-dev)! - End a run cleanly with `runtime_profile_changed` when an active issue moves to a different runtime profile, even if only the model changes. The continuation starts a fresh session on the current profile ([#1106](https://github.com/hojinzs/github-symphony/issues/1106)).

- [#1247](https://github.com/hojinzs/github-symphony/pull/1247) [`542a0ff`](https://github.com/hojinzs/github-symphony/commit/542a0ffd13b7919cfa7691c89ddbf08c6208f3d9) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Prevent repository-configured Git programs from receiving worker credentials during workspace progress and identity checks ([#1241](https://github.com/hojinzs/github-symphony/issues/1241)).

## 3.0.3

### Patch Changes

- [#1170](https://github.com/hojinzs/github-symphony/pull/1170) [`2fd064a`](https://github.com/hojinzs/github-symphony/commit/2fd064ab1ffbf79b2924ffc71d89144b2ab1c21f) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Pass the configured runtime model to Claude and custom commands. Custom commands no longer inherit a host `SYMPHONY_AGENT_MODEL` when the workflow omits the model ([#1165](https://github.com/hojinzs/github-symphony/issues/1165)).

- [#1117](https://github.com/hojinzs/github-symphony/pull/1117) [`1bd0286`](https://github.com/hojinzs/github-symphony/commit/1bd028655d91818a1a19e11c53a2c2e34fa6eb7a) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Inherit the daemon's `CODEX_HOME` unless a project overrides it. Refresh expiring Codex logins once on the host and keep refresh tokens out of worker homes ([#1113](https://github.com/hojinzs/github-symphony/issues/1113)).

- [#1162](https://github.com/hojinzs/github-symphony/pull/1162) [`1badd47`](https://github.com/hojinzs/github-symphony/commit/1badd47935fec3f41a6bd03d8a5adca33f0a0f01) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Resume dispatch after the displayed Codex reset minute, limit retries if credits are still unavailable, and log pause changes. Ignore unreadable pause files so polling continues ([#1156](https://github.com/hojinzs/github-symphony/issues/1156)).

- [#1169](https://github.com/hojinzs/github-symphony/pull/1169) [`4644441`](https://github.com/hojinzs/github-symphony/commit/4644441dc9805b085b03779f3ceaa83ff71c03bb) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Honor `runtime.model` in both Codex launch paths while preserving existing arguments when the model is unset ([#1164](https://github.com/hojinzs/github-symphony/issues/1164)).

- [#1152](https://github.com/hojinzs/github-symphony/pull/1152) [`a87db7e`](https://github.com/hojinzs/github-symphony/commit/a87db7ee7983c5b4636a16b9506287eb5b160bba) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Pause dispatch across projects sharing a Codex login when usage runs out. Show the reset in `project status` and resume interrupted work automatically without spending issue retries ([#1137](https://github.com/hojinzs/github-symphony/issues/1137)).

- [#1142](https://github.com/hojinzs/github-symphony/pull/1142) [`e88cc2a`](https://github.com/hojinzs/github-symphony/commit/e88cc2ae19dced787a1cb7e0fd304f3347724d85) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Guide new users from doctor to setup or the first project start, while keeping missing configuration in previously started projects a failure ([#1138](https://github.com/hojinzs/github-symphony/issues/1138)).

- [#1129](https://github.com/hojinzs/github-symphony/pull/1129) [`80382e8`](https://github.com/hojinzs/github-symphony/commit/80382e81dc4d43accf5681850167707ecd9a0a7d) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Verify installed fleet agents, project recovery after a listener crash, and Linux and macOS service isolation before release ([#1025](https://github.com/hojinzs/github-symphony/issues/1025)).

- [#1168](https://github.com/hojinzs/github-symphony/pull/1168) [`85d213d`](https://github.com/hojinzs/github-symphony/commit/85d213d823c461a7daf305af1856deb8c2a68874) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Report orchestrator start and stop reasons in enabled OTLP logs and link restarts to the previous instance when available ([#1067](https://github.com/hojinzs/github-symphony/issues/1067)).

- [#1118](https://github.com/hojinzs/github-symphony/pull/1118) [`36b513b`](https://github.com/hojinzs/github-symphony/commit/36b513b2f5659527f7f4c6ccf65b00f38b8d304e) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Record each orchestrator start with its cause and telemetry instance ID, and save a diagnostic code when workflow validation prevents startup ([#1065](https://github.com/hojinzs/github-symphony/issues/1065)).

- [#1161](https://github.com/hojinzs/github-symphony/pull/1161) [`68217d9`](https://github.com/hojinzs/github-symphony/commit/68217d9845b509a0d75c72f401b76f09b1affa72) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Continue workspace cleanup and retry recovery for readable GitHub issues when another issue is inaccessible or missing its Project status. Show skipped issues in `project status` ([#1134](https://github.com/hojinzs/github-symphony/issues/1134)).

- [#1119](https://github.com/hojinzs/github-symphony/pull/1119) [`cb2b1a6`](https://github.com/hojinzs/github-symphony/commit/cb2b1a618bea86b34233c986bcbcbbc5201fe70b) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Document private Control Plane installation, server-first upgrades, agent enrollment and recovery on Linux and macOS ([#1024](https://github.com/hojinzs/github-symphony/issues/1024)).

- [#1167](https://github.com/hojinzs/github-symphony/pull/1167) [`9180158`](https://github.com/hojinzs/github-symphony/commit/918015883641bf91001514f5abd8ea1575009f74) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Preserve customized workflows during `workflow init`. Non-interactive runs exit with code 1 when replacement is needed, and interactive runs ask before replacing a file with No as the default ([#1159](https://github.com/hojinzs/github-symphony/issues/1159)).

- [#1155](https://github.com/hojinzs/github-symphony/pull/1155) [`3253d4e`](https://github.com/hojinzs/github-symphony/commit/3253d4e0ccb55227e25446bc038713dc7887e26a) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Recover a lost project.json with `doctor --fix` without replacing WORKFLOW.md. Doctor reports invalid workflows for manual repair. Setup asks before replacement, and `setup --non-interactive` exits with status 1 if the workflow exists ([#1150](https://github.com/hojinzs/github-symphony/issues/1150)).

- [#1157](https://github.com/hojinzs/github-symphony/pull/1157) [`c76242b`](https://github.com/hojinzs/github-symphony/commit/c76242b13b105d200450af507f00495b91dda676) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Record project stop requests and exit reasons, including forced stops, and show the start cause and last recorded exit in project status ([#1066](https://github.com/hojinzs/github-symphony/issues/1066)).

- [#1132](https://github.com/hojinzs/github-symphony/pull/1132) [`8feba49`](https://github.com/hojinzs/github-symphony/commit/8feba49316a5006d24ec3e30cf07d51207786092) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Release convergence locks on confirmed retries and recognize tracker changes in the same second as completion. Show recovery instructions in `project status` for locked issues and skip warnings for queued retries ([#1131](https://github.com/hojinzs/github-symphony/issues/1131)).

- [#1136](https://github.com/hojinzs/github-symphony/pull/1136) [`e18f074`](https://github.com/hojinzs/github-symphony/commit/e18f0741f1352cb1bddca143116aa251fdc4b4e0) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Limit repeated workflow reload warnings to once per minute and hide local paths and stack traces in normal output and project status. Use `--verbose` to see stack traces ([#1111](https://github.com/hojinzs/github-symphony/issues/1111)).

- [#1130](https://github.com/hojinzs/github-symphony/pull/1130) [`9d759f5`](https://github.com/hojinzs/github-symphony/commit/9d759f5d47fb2a4176d01b951f642523f0f90796) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Reset exhausted retries when a poll observes a different tracker state, including Backlog. Show exhausted issues and recovery instructions in `project status` ([#1128](https://github.com/hojinzs/github-symphony/issues/1128)).

- [#1141](https://github.com/hojinzs/github-symphony/pull/1141) [`daf63ad`](https://github.com/hojinzs/github-symphony/commit/daf63ad2c2352fe1facb4d951238dcf84f45bb16) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Keep tracker state reads and transition confirmations responsive while another issue’s workspace hook runs, and preserve confirmed progress when a worker exits ([#1133](https://github.com/hojinzs/github-symphony/issues/1133)).

- [#1125](https://github.com/hojinzs/github-symphony/pull/1125) [`04e1253`](https://github.com/hojinzs/github-symphony/commit/04e1253defbf258d9e5a8c065247e65dc6c714f0) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Allow workers to start while another workspace hook runs. Retry turn lease timeouts and connection failures without spending the issue's failure budget when the first lease remains unreachable ([#1116](https://github.com/hojinzs/github-symphony/issues/1116)).

- [#1124](https://github.com/hojinzs/github-symphony/pull/1124) [`9ca482e`](https://github.com/hojinzs/github-symphony/commit/9ca482e2beb6301bcf0ba08c423eceb3f920fe73) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Warn about retired `comment_body` instructions in doctor and workflow validate, explain the tracker-state rejection, and pause repository dispatch after repeated rejections across issues ([#1114](https://github.com/hojinzs/github-symphony/issues/1114)).

- [#1166](https://github.com/hojinzs/github-symphony/pull/1166) [`f676b85`](https://github.com/hojinzs/github-symphony/commit/f676b85236fa87fd14b08bb91c6b30a2926dfb18) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Reject blank model names in default and named runtimes. Named profiles now inherit default timeouts when `timeouts:` is bare or null ([#1163](https://github.com/hojinzs/github-symphony/issues/1163)).

- [#1121](https://github.com/hojinzs/github-symphony/pull/1121) [`6202144`](https://github.com/hojinzs/github-symphony/commit/620214458a8a541d666a2373b01567b53a93ac86) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Validate named runtime profiles, model settings, state mappings and per-runtime concurrency limits in WORKFLOW.md. Dispatch continues to use the default runtime ([#1101](https://github.com/hojinzs/github-symphony/issues/1101)).

- [#1147](https://github.com/hojinzs/github-symphony/pull/1147) [`967b7d7`](https://github.com/hojinzs/github-symphony/commit/967b7d7e0410a5b314a78f5283c9ef1735d80660) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Wait for head CI before landing when GitHub marks no checks as required. Warn in `doctor` when the default branch has no required checks ([#1145](https://github.com/hojinzs/github-symphony/issues/1145)).

- [#1140](https://github.com/hojinzs/github-symphony/pull/1140) [`d77669e`](https://github.com/hojinzs/github-symphony/commit/d77669ee9e5b0819538e4f5922298d051bce4c72) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Keep retry attempts and failure budgets intact when GitHub rate-limits tracker reads. Show the next read time in status and resume automatically when the wait ends ([#1135](https://github.com/hojinzs/github-symphony/issues/1135)).

- [#1154](https://github.com/hojinzs/github-symphony/pull/1154) [`fa9f555`](https://github.com/hojinzs/github-symphony/commit/fa9f5557fc89291c2388f61d80f6636db1ffa6d7) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Use trusted base or host workflow rules for Land, read every page of checks, and require verified rerun evidence before ignoring cancelled jobs ([#1153](https://github.com/hojinzs/github-symphony/issues/1153)).

## 3.0.2

### Patch Changes

- [#1112](https://github.com/hojinzs/github-symphony/pull/1112) [`976ceb9`](https://github.com/hojinzs/github-symphony/commit/976ceb9c8faff7c7dc7147fde5121d0099ead337) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Allocate registered management-agent project identities through the authenticated fleet API using the current session, so default installed CLI agents can publish prepared folders without fixture UUID maps ([#1061](https://github.com/hojinzs/github-symphony/issues/1061)). Preserve canonical local allowlists and reject foreign, revoked and obsolete sessions.

## 3.0.1

### Patch Changes

- [#1035](https://github.com/hojinzs/github-symphony/pull/1035) [`fc50fa4`](https://github.com/hojinzs/github-symphony/commit/fc50fa40937b181651e2cb553e5fc48a19d96353) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Add the orchestrator's internal structured Logs OTLP/protobuf pipeline with bounded queues, retries and shutdown, isolated resource identity, and safe local loss diagnostics ([#993](https://github.com/hojinzs/github-symphony/issues/993)). Production OTLP activation remains gated until the complete pipeline passes packaged audits.

- [#1039](https://github.com/hojinzs/github-symphony/pull/1039) [`6a97b8d`](https://github.com/hojinzs/github-symphony/commit/6a97b8dccdb771fdb2a9e3e0f5e1f6deec0ea5ff) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Ship the typed management-agent module with protected enrollment persistence and a foreground HTTPS heartbeat/poll runtime, exclusive sessions and bounded reconnect recovery ([#1009](https://github.com/hojinzs/github-symphony/issues/1009), Epic [#983](https://github.com/hojinzs/github-symphony/issues/983)).

  The fleet store upgrades lifecycle schema v2 to session schema v3 while preserving commands; version-2 fleet binaries reject the upgraded database.

- [#1047](https://github.com/hojinzs/github-symphony/pull/1047) [`764f582`](https://github.com/hojinzs/github-symphony/commit/764f582bd397f6a653e4d0b1debcc9627a9b3e58) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Add a bundled management-agent inventory publisher and fleet observation projections with atomic inventory revisions, receipt-based freshness, indexed paged queries, advisory tracker-scope warnings, replacement-agent identity fencing and bounded unpublished identity allocation ([#1010](https://github.com/hojinzs/github-symphony/issues/1010), Epic [#983](https://github.com/hojinzs/github-symphony/issues/983)).

- [#1045](https://github.com/hojinzs/github-symphony/pull/1045) [`8cd0393`](https://github.com/hojinzs/github-symphony/commit/8cd03937c958a00a46b2012e63b24744fd24ea3d) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Add durable management-agent command execution and process reconciliation ([#1012](https://github.com/hojinzs/github-symphony/issues/1012),
  Epic [#983](https://github.com/hojinzs/github-symphony/issues/983)). Persist claim/effect/result evidence, retry lost result acknowledgments,
  and recover interrupted lifecycle commands without repeating effects or signaling
  replacement orchestrators. Expose the executor and journal through the bundled
  management-agent module and compose delivery under the foreground owner lock.

- [#1052](https://github.com/hojinzs/github-symphony/pull/1052) [`a4c5349`](https://github.com/hojinzs/github-symphony/commit/a4c5349ad80fda94a35fbb8fd1a9e9543ec2c9ea) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Package the macOS management-agent LaunchAgent adapter and isolated project launcher with safe installation recovery and service lifecycle preservation of managed projects ([#1016](https://github.com/hojinzs/github-symphony/issues/1016), Epic [#983](https://github.com/hojinzs/github-symphony/issues/983)). Public agent command routing remains a separate integration boundary.

- [#1032](https://github.com/hojinzs/github-symphony/pull/1032) [`eb8dbe5`](https://github.com/hojinzs/github-symphony/commit/eb8dbe57cbd23cb261934571d3728ba0177f046a) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Document the Graphite operator interaction and accessibility handoff with connected Figma prototypes and review evidence ([#1018](https://github.com/hojinzs/github-symphony/issues/1018), Epic [#983](https://github.com/hojinzs/github-symphony/issues/983)). This design delivery does not add CLI commands or ship the fleet management runtime.

- [#1083](https://github.com/hojinzs/github-symphony/pull/1083) [`a01a20b`](https://github.com/hojinzs/github-symphony/commit/a01a20b86f20a5f793afbf6ebc758b1788e8ba22) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Add private fleet environment list and connection UI composition with separate setup-command/token copying, persisted reopen, enrollment recovery and authenticated first-signal status with inventory-outage-safe management access and filtered project navigation ([#1019](https://github.com/hojinzs/github-symphony/issues/1019), Epic [#983](https://github.com/hojinzs/github-symphony/issues/983)).

- [#1038](https://github.com/hojinzs/github-symphony/pull/1038) [`f1d89f1`](https://github.com/hojinzs/github-symphony/commit/f1d89f19d94910b718d739daa12431a54d2bb9a9) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Add the internal fleet lifecycle command ledger and recovery API with durable idempotency, transactional claims, project fencing, audited unknown closure and retained results for Control Plane integrations ([#1011](https://github.com/hojinzs/github-symphony/issues/1011), Epic [#983](https://github.com/hojinzs/github-symphony/issues/983)).

- [#1004](https://github.com/hojinzs/github-symphony/pull/1004) [`e189b56`](https://github.com/hojinzs/github-symphony/commit/e189b565d6b5e1ab179a63c67a8a688a3bd0df47) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Keep durable local events and committed status authoritative while offering optional telemetry callbacks without awaiting export or changing tick health. Preserve supplied token measurement provenance during recovery ([#992](https://github.com/hojinzs/github-symphony/issues/992)).

- [#1028](https://github.com/hojinzs/github-symphony/pull/1028) [`095b866`](https://github.com/hojinzs/github-symphony/commit/095b866a0f1c0cad449787f8b5bfb54e0f6e9613) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Add expected-target project stop arguments that reject replaced or unverified processes without signals or record deletion, and use a private local shutdown endpoint to prevent PID reuse from redirecting graceful stop. Restart existing daemons with the new CLI before using this mode. Implements [#1006](https://github.com/hojinzs/github-symphony/issues/1006) (Epic [#983](https://github.com/hojinzs/github-symphony/issues/983)).

- [#1046](https://github.com/hojinzs/github-symphony/pull/1046) [`f70dd5e`](https://github.com/hojinzs/github-symphony/commit/f70dd5e6711c76b3ebbd3b0723ebbaa0f3e79ba0) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Add bounded fleet read and detail service APIs with explicit expiry, historical and unavailable results, preserving existing project and per-project web commands ([#1014](https://github.com/hojinzs/github-symphony/issues/1014), Epic [#983](https://github.com/hojinzs/github-symphony/issues/983)).

- [#1090](https://github.com/hojinzs/github-symphony/pull/1090) [`6baf0c0`](https://github.com/hojinzs/github-symphony/commit/6baf0c08387cfc8da25010b6c394ab200be9dc0f) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Add `gh-symphony control-plane run --config <file>` with a private fleet HTTPS listener, strict TLS/proxy configuration, browser and agent authentication boundaries, readiness and graceful shutdown. Preserve environments across restart and accept zero-project agent first signals ([#1089](https://github.com/hojinzs/github-symphony/issues/1089)).

  Bound enrollment requests and avoid repeated parsing of large agent inventories to keep the listener responsive.

- [#1078](https://github.com/hojinzs/github-symphony/pull/1078) [`7fb7b47`](https://github.com/hojinzs/github-symphony/commit/7fb7b47e48c3418c27bbdc96218c5c83809eb293) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Allow fleet stop submission for invalid workflows while retaining start validation and local process identity safety ([#1050](https://github.com/hojinzs/github-symphony/issues/1050)).

- [#1031](https://github.com/hojinzs/github-symphony/pull/1031) [`06aed3b`](https://github.com/hojinzs/github-symphony/commit/06aed3bd18ad1bf3020f899fa700c83e5df0849b) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Add internal Fleet Control Plane configuration, private SQLite persistence, atomic one-use enrollment and transactional credential revocation and same-origin browser session/CSRF validation for [#1008](https://github.com/hojinzs/github-symphony/issues/1008) (Epic [#983](https://github.com/hojinzs/github-symphony/issues/983)), preserving existing per-project commands.

- [#1056](https://github.com/hojinzs/github-symphony/pull/1056) [`bf67a66`](https://github.com/hojinzs/github-symphony/commit/bf67a668bcd7a77effb5ab97541e212c9f49e876) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Add fleet project inventory and runtime detail UI composition with fresh-only workspace totals, responsive Graphite rows, filters and historical offline/unmanaged guidance ([#1020](https://github.com/hojinzs/github-symphony/issues/1020), Epic [#983](https://github.com/hojinzs/github-symphony/issues/983)). Keep fleet listener and lifecycle/history wiring explicit and separate from per-project web behavior.

- [#1051](https://github.com/hojinzs/github-symphony/pull/1051) [`cc2ea88`](https://github.com/hojinzs/github-symphony/commit/cc2ea88873cb3a0d9b3e61062a48c4f1ce6706c8) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Add Linux management-agent user-service adapters with saved-identity installation recovery, linger diagnosis and isolated systemd project launch ([#1015](https://github.com/hojinzs/github-symphony/issues/1015), Epic [#983](https://github.com/hojinzs/github-symphony/issues/983)).

  Diagnose unsupported manager XDG configuration and legacy cgroups before installation, accept vendor service defaults, and reclaim empty retained project units without stopping live projects.

- [#1034](https://github.com/hojinzs/github-symphony/pull/1034) [`95ec557`](https://github.com/hojinzs/github-symphony/commit/95ec5577cd1fe057b35f35770d1d4e359d2087b0) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Add the bundled local management adapter with a private canonical project allowlist, persistent agent identity, verified start/stop recovery, and management credential filtering. Preserve existing alias runtime IDs and canonical project stop/status routing ([#1007](https://github.com/hojinzs/github-symphony/issues/1007), Epic [#983](https://github.com/hojinzs/github-symphony/issues/983)).

- [#1002](https://github.com/hojinzs/github-symphony/pull/1002) [`b4eee4d`](https://github.com/hojinzs/github-symphony/commit/b4eee4d630fd0a39387be95363c2a76b1f3247f0) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Carry runtime kind and measured token provenance in worker updates, distinguishing valid measured zero from initialized counters while preserving session deltas. Workers can start with enabled OTLP and unresolved exporter references without inheriting exporter secrets ([#990](https://github.com/hojinzs/github-symphony/issues/990)).

- [#1029](https://github.com/hojinzs/github-symphony/pull/1029) [`df3a230`](https://github.com/hojinzs/github-symphony/commit/df3a230a3523bb5e6491b7eac9a1d2da5ded192b) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Document the OhMySymphony visual system and operator screen redesign, including
  shared Figma foundations, reusable components and widgets, state contracts and
  handoff evidence for Control Plane UI implementation. This design delivery does
  not add runtime commands or change orchestration behavior.

- [#1033](https://github.com/hojinzs/github-symphony/pull/1033) [`657416e`](https://github.com/hojinzs/github-symphony/commit/657416ef4a1a93488a5efd5fac2e786c90f3aabb) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Protect OTLP exporter credentials at orchestrator worker and hook boundaries, rejecting shared agent/tracker auth names even when export is disabled ([#991](https://github.com/hojinzs/github-symphony/issues/991)).

- [#1040](https://github.com/hojinzs/github-symphony/pull/1040) [`f5185b5`](https://github.com/hojinzs/github-symphony/commit/f5185b5a4f7366cf115a722daf54e4c1a8ccad6a) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Freeze OTLP exporter settings from the first usable workflow and expose safe applied/pending restart diagnostics. Bound concurrent Logs/Metrics shutdown to one five-second deadline while keeping exporter failures separate from coordination health. Production activation remains gated pending packaged audits, and rejected startup exits once with code 1 instead of retrying ([#995](https://github.com/hojinzs/github-symphony/issues/995)).

  Any error escaping continuous-mode startup now drains the service, releases its lock and exits with code 1 instead of retrying; a process supervisor is responsible for restarting it.

- [#1037](https://github.com/hojinzs/github-symphony/pull/1037) [`06e514f`](https://github.com/hojinzs/github-symphony/commit/06e514f77e2aecbc0034fc2a4d2a2c2dc349f8cc) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Prepare snapshot Metrics export with cumulative process outcomes and duration, absolute retained-history gauges, and measured Codex token omission rules ([#994](https://github.com/hojinzs/github-symphony/issues/994)). Production activation remains gated pending the complete pipeline and packaged audits.

- [#1097](https://github.com/hojinzs/github-symphony/pull/1097) [`374d97a`](https://github.com/hojinzs/github-symphony/commit/374d97af510d270a896654a2f63c316669298803) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Keep dispatch running with the last-known-good workflow when OTLP auth references stop resolving after startup, while preserving reload diagnostics and child credential isolation ([#1095](https://github.com/hojinzs/github-symphony/issues/1095)).

- [#1081](https://github.com/hojinzs/github-symphony/pull/1081) [`7d4b220`](https://github.com/hojinzs/github-symphony/commit/7d4b2200dd6db4b84bbf416969fca1ab558a8750) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Share SDK-free OTLP runtime validation with doctor and show safe actionable remediation without credential values ([#1053](https://github.com/hojinzs/github-symphony/issues/1053)).

  Exporter credential ownership conflicts now report a fixed value-free message at `observability.otlp` instead of naming the conflicting environment variable at `observability.otlp.headers`. Consumers matching the previous validation path or message must update their handling.

- [#1060](https://github.com/hojinzs/github-symphony/pull/1060) [`52bf71a`](https://github.com/hojinzs/github-symphony/commit/52bf71a1d664c7bb164a70cea1ccea4dac3f72a4) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Add shared `agent setup`, enrollment, service, foreground and project-registration commands with hidden token input, saved-identity resume and native user-service routing ([#1017](https://github.com/hojinzs/github-symphony/issues/1017), Epic [#983](https://github.com/hojinzs/github-symphony/issues/983)).

- [#1098](https://github.com/hojinzs/github-symphony/pull/1098) [`1d5086d`](https://github.com/hojinzs/github-symphony/commit/1d5086d69ed526a9eca3e926d3c24d4141f9a4f2) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Discard invalid ambient OTEL resource attributes with safe doctor/status diagnostics while keeping workflow YAML strict. Treat blank OTLP transport environment values as unset and trim the SDK disable veto ([#1096](https://github.com/hojinzs/github-symphony/issues/1096)).

- [#1085](https://github.com/hojinzs/github-symphony/pull/1085) [`465a296`](https://github.com/hojinzs/github-symphony/commit/465a2963fe325dc65099f299828011e154909d65) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Document the shared CLI command tree, installation, help/version and existing project compatibility with host management agents, including current fleet composition limits ([#1023](https://github.com/hojinzs/github-symphony/issues/1023), Epic [#983](https://github.com/hojinzs/github-symphony/issues/983)).

- [#1057](https://github.com/hojinzs/github-symphony/pull/1057) [`1b60bb5`](https://github.com/hojinzs/github-symphony/commit/1b60bb5ae91849242591794814a85188f71e8a20) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Add fleet lifecycle confirmation, command history and audited unknown-outcome recovery UI composition ([#1021](https://github.com/hojinzs/github-symphony/issues/1021), Epic [#983](https://github.com/hojinzs/github-symphony/issues/983)), preserving independent process observations and eligible Stop for invalid workflows.

- [#1027](https://github.com/hojinzs/github-symphony/pull/1027) [`c35d59d`](https://github.com/hojinzs/github-symphony/commit/c35d59d8154d10cbfe96aad7fb5459ec76075133) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Add validated v1 management protocol contracts for future CLI agent and fleet integrations ([#1005](https://github.com/hojinzs/github-symphony/issues/1005), Epic [#983](https://github.com/hojinzs/github-symphony/issues/983)). Preserve existing project commands and the per-project web server.

- [#1088](https://github.com/hojinzs/github-symphony/pull/1088) [`18b14fd`](https://github.com/hojinzs/github-symphony/commit/18b14fd6785400b264b7ca4baa9331f616fdc30e) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Count excluded and missing required pickup labels under pickupLabel in GitHub dispatchability log events, preserving earlier eligibility reasons ([#1087](https://github.com/hojinzs/github-symphony/issues/1087)).

  Emit exclusion counts even with wildcard repository scope and assigned-only mode disabled.

- [#1058](https://github.com/hojinzs/github-symphony/pull/1058) [`5b27aea`](https://github.com/hojinzs/github-symphony/commit/5b27aea2366caf5d3360dc4f2a6f14000be7b83b) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Add private fleet run history and bounded log views with explicit rotation resets and historical offline content, efficient UTF-8 retention and browser-session reload guidance ([#1022](https://github.com/hojinzs/github-symphony/issues/1022), Epic [#983](https://github.com/hojinzs/github-symphony/issues/983)).

- [#1036](https://github.com/hojinzs/github-symphony/pull/1036) [`f59bf06`](https://github.com/hojinzs/github-symphony/commit/f59bf06f26f4426a5126f0d26882b693da629d30) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Add the local management agent's contained, bounded run history and log read adapter with secret-safe metadata and rotation/reset cursors ([#1013](https://github.com/hojinzs/github-symphony/issues/1013), Epic [#983](https://github.com/hojinzs/github-symphony/issues/983)).

## 3.0.0

### Major Changes

- [#913](https://github.com/hojinzs/github-symphony/pull/913) [`b3c1b7b`](https://github.com/hojinzs/github-symphony/commit/b3c1b7bede01482f1f17fc3e0bc9872e775b9013) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Move repository population out of the orchestrator and into the shipped default `after_create` hook, preserving fresh-workspace cleanup and non-destructive reuse ([#901](https://github.com/hojinzs/github-symphony/issues/901)).

  Before upgrading, configure `hooks.after_create` and enable trusted hooks with
  `SYMPHONY_ALLOW_WORKFLOW_HOOKS=1`. The obsolete `cache status` and `cache prune`
  commands are removed; existing linked-worktree workspaces still require their
  legacy bare cache until those workspaces are removed and recreated.

- [#911](https://github.com/hojinzs/github-symphony/pull/911) [`0b92091`](https://github.com/hojinzs/github-symphony/commit/0b92091ba950c80df3384ffd78c937f37c65d2f4) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Remove the `gh-symphony instances` command, the host-global orchestrator instance registry, and the registry-backed `project start --allow-duplicate` option ([#906](https://github.com/hojinzs/github-symphony/issues/906)). The removal also drops the cross-runtime-root check that prevented starting the same project twice; project locks continue to prevent duplicate starts within one runtime root.

  The `instance` field is no longer present in `project list` JSON output. Use `project status --project-dir <path>` for daemon liveness and runtime status. Existing daemon PID records and project locks continue to support the project lifecycle commands.

  After upgrading, `~/.gh-symphony/instances/` is unused and can be deleted manually.

### Minor Changes

- [#912](https://github.com/hojinzs/github-symphony/pull/912) [`fa8cca2`](https://github.com/hojinzs/github-symphony/commit/fa8cca28148cd5c1d4ec01bffe0c73b924ff9485) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Require the declared direct host GitHub credential for tracker polling and the host-owned `github_graphql` tool. The same token takes precedence for Git publication and must permit repository pushes ([#902](https://github.com/hojinzs/github-symphony/issues/902)).

### Patch Changes

- [#924](https://github.com/hojinzs/github-symphony/pull/924) [`fcbc3be`](https://github.com/hojinzs/github-symphony/commit/fcbc3be587d7e1e14da37b389b780c550603d801) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Remove the agent-provider credential broker and cache plumbing. Codex now uses direct OpenAI environment credentials or staged local login, while bare Claude runtimes require a direct `ANTHROPIC_API_KEY` ([#904](https://github.com/hojinzs/github-symphony/issues/904)).

- [#945](https://github.com/hojinzs/github-symphony/pull/945) [`71479b1`](https://github.com/hojinzs/github-symphony/commit/71479b17975a6bb56a78c2519dc30643aa1a8516) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Keep generated Land conflict recovery guidance portable across repository package managers and document every Land lifecycle outcome ([#939](https://github.com/hojinzs/github-symphony/issues/939)).

- [#919](https://github.com/hojinzs/github-symphony/pull/919) [`db7f44e`](https://github.com/hojinzs/github-symphony/commit/db7f44e4d71d5ed8b1c13f02b03a536227944389) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Stop the orchestrator from authoring tracker comments during state transitions or linked pull request reconciliation ([#907](https://github.com/hojinzs/github-symphony/issues/907)). The tracker-state API now rejects the retired `comment_body` field, and worker policy publishes status reports only after confirmed transition readback.

- [#936](https://github.com/hojinzs/github-symphony/pull/936) [`a737db1`](https://github.com/hojinzs/github-symphony/commit/a737db16bbdcade954afeaa41b66e92e8c914feb) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Validate project-root and absolute workflow hook scripts before dispatch when hook execution is trusted, surface workspace-relative hooks as deferred until reconciliation, and report invalid hook paths in the default doctor diagnostics for [#929](https://github.com/hojinzs/github-symphony/issues/929). Disabled hooks remain non-blocking, while doctor still diagnoses their paths. Bare command names are script paths relative to the hook's execution directory, so missing bare-name scripts now fail validation instead of being treated as inline commands.

- [#957](https://github.com/hojinzs/github-symphony/pull/957) [`1ddc6b4`](https://github.com/hojinzs/github-symphony/commit/1ddc6b40f108fd0b5cbd9d4c459d8fe880cedb55) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Validate workflow hook path syntax and locally resolvable hook scripts in `workflow validate` ([#948](https://github.com/hojinzs/github-symphony/issues/948)).

- [#923](https://github.com/hojinzs/github-symphony/pull/923) [`1a20ef0`](https://github.com/hojinzs/github-symphony/commit/1a20ef0f6270d94baf106651577bad0a975dc68f) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Publish assigned branches with the direct host GitHub credential and remove the Git credential helper's broker fetch path ([#903](https://github.com/hojinzs/github-symphony/issues/903)).

- [#931](https://github.com/hojinzs/github-symphony/pull/931) [`7c67b97`](https://github.com/hojinzs/github-symphony/commit/7c67b97bdea12a7422464b08cae539c82d65c217) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Ship the Land-bounce policy guards in generated workflow skills so merged pull requests and approval-absorbed review threads are classified correctly ([#928](https://github.com/hojinzs/github-symphony/issues/928)).

- [#880](https://github.com/hojinzs/github-symphony/pull/880) [`19778b9`](https://github.com/hojinzs/github-symphony/commit/19778b9ff69573b13827a988f59ee2648fb4fb07) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Keep `USERPROFILE` aligned with the isolated agent child home in both built-in runtimes while preserving declared secret exclusions from the child environment ([#870](https://github.com/hojinzs/github-symphony/issues/870)).

- [#886](https://github.com/hojinzs/github-symphony/pull/886) [`5bc1374`](https://github.com/hojinzs/github-symphony/commit/5bc137470a2006585d2cbf435accccfc4d5c6a69) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Reject malformed or unknown `SYMPHONY_WORKFLOW_HOOK_ENV_ALLOWLIST` entries instead of silently ignoring them, and document the coding-agent child environment boundary ([#871](https://github.com/hojinzs/github-symphony/issues/871)).

- [#958](https://github.com/hojinzs/github-symphony/pull/958) [`ce4c21a`](https://github.com/hojinzs/github-symphony/commit/ce4c21a3ecd8d0c8a9bde54f48326b56ea59ad0e) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Keep generated Land approval checks bound to the current pull request head ([#954](https://github.com/hojinzs/github-symphony/issues/954)).

- [#955](https://github.com/hojinzs/github-symphony/pull/955) [`71cd2a4`](https://github.com/hojinzs/github-symphony/commit/71cd2a4513d7248e54461b447730053accb27fec) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Report stale standalone project workflow copies in status and doctor while treating repositories with no committed `WORKFLOW.md` as an intentional non-warning policy layout ([#952](https://github.com/hojinzs/github-symphony/issues/952)).

- [#884](https://github.com/hojinzs/github-symphony/pull/884) [`f59e24a`](https://github.com/hojinzs/github-symphony/commit/f59e24a8736874755cdd3a0379e70c866cbc2b84) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Report the effective runtime timeout values and their configuration source from `workflow validate`, including a stable three-field JSON timeout object ([#882](https://github.com/hojinzs/github-symphony/issues/882)).

- [#941](https://github.com/hojinzs/github-symphony/pull/941) [`43f7bdd`](https://github.com/hojinzs/github-symphony/commit/43f7bddb79b270a9827b5892e1ffe3988848710a) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Prevent duplicate orchestrators from starting for the same project folder through different runtime roots ([#921](https://github.com/hojinzs/github-symphony/issues/921)).

- [#949](https://github.com/hojinzs/github-symphony/pull/949) [`4917816`](https://github.com/hojinzs/github-symphony/commit/4917816f2bebf9a4fdcb88fa929550a976563a5e) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Preserve legacy `codex` timeout declarations when a runtime block omits all or part of `runtime.timeouts`, and report each effective timeout's source through the `runtimeTimeoutSources` validation summary ([#888](https://github.com/hojinzs/github-symphony/issues/888)).

- [#915](https://github.com/hojinzs/github-symphony/pull/915) [`66eaf9b`](https://github.com/hojinzs/github-symphony/commit/66eaf9b5873fb9089c21e416a84fed3040ff96f3) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Keep dirty recovery workspaces in place and continue with an observable warning instead of quarantining or attributing their changes. Recovery from a workspace on another issue's branch now starts from a stable fresh path while reporting the retained path and branch ([#905](https://github.com/hojinzs/github-symphony/issues/905)).

- [#932](https://github.com/hojinzs/github-symphony/pull/932) [`d1c07b4`](https://github.com/hojinzs/github-symphony/commit/d1c07b454b671fe1636222d795f17ccc014bcacd) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Stop reporting the redundant worker GitHub credential diagnostic whose failure was already covered by the host authentication check ([#908](https://github.com/hojinzs/github-symphony/issues/908)).

## 2.0.1

### Patch Changes

- [#873](https://github.com/hojinzs/github-symphony/pull/873) [`519b1cf`](https://github.com/hojinzs/github-symphony/commit/519b1cfce7bf96b75becdee6be00e3ad21a24216) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Reject host Git and SSH credential environment names in custom runtime authentication settings instead of silently removing them from the agent child environment ([#868](https://github.com/hojinzs/github-symphony/issues/868)).

## 2.0.0

### Major Changes

- [#860](https://github.com/hojinzs/github-symphony/pull/860) [`03192ae`](https://github.com/hojinzs/github-symphony/commit/03192aed03de4da1b14646e6f86bcedb15abf6f0) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Remove repo-embedded orchestration and the configurable clone population strategy, leaving standalone projects with worktree-backed issue workspaces while continuing to load legacy project state with removed fields ignored ([#850](https://github.com/hojinzs/github-symphony/issues/850)).

- [#858](https://github.com/hojinzs/github-symphony/pull/858) [`0944059`](https://github.com/hojinzs/github-symphony/commit/0944059a352b07cd1c6ed1698b7e29434f855c3d) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Retire the `repo` command surface in favor of explicit `project start --project-dir <path>` orchestration, including safe daemon respawn and legacy daemon stopping ([#849](https://github.com/hojinzs/github-symphony/issues/849)).

### Patch Changes

- [#835](https://github.com/hojinzs/github-symphony/pull/835) [`2f89d56`](https://github.com/hojinzs/github-symphony/commit/2f89d566ae7e90ee6d887dba6fd9126d88f36cea) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Bound Codex runtime git credential token-broker requests so a hung broker fails with an attributable timeout instead of blocking git indefinitely ([#833](https://github.com/hojinzs/github-symphony/issues/833)).

- [#819](https://github.com/hojinzs/github-symphony/pull/819) [`310862d`](https://github.com/hojinzs/github-symphony/commit/310862d378a29503d36ad5218f8622c46a68c845) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Deduplicate unchanged retry capacity-postponement events so saturated reservations retain one operator-visible signal without growing the event log on every reconciliation poll ([#806](https://github.com/hojinzs/github-symphony/issues/806)).

- [#842](https://github.com/hojinzs/github-symphony/pull/842) [`dd6eb0b`](https://github.com/hojinzs/github-symphony/commit/dd6eb0b3fc72887379b4a50e537934943c1753c9) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Fail GitHub and Linear workers before agent launch when their effective tracker credential is missing, expose skipped dispatches and remediation in status warnings, and make `doctor` validate the selected tenant's worker GitHub credential for [#813](https://github.com/hojinzs/github-symphony/issues/813).

- [#863](https://github.com/hojinzs/github-symphony/pull/863) [`dba57b9`](https://github.com/hojinzs/github-symphony/commit/dba57b9af83bb2413a1233eb78e9b15d104403e8) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Resolve each worker's project environment after workspace hooks so same-run `.env` refreshes, credential checks, and the comparable project-environment digest stay consistent ([#834](https://github.com/hojinzs/github-symphony/issues/834)).

- [#837](https://github.com/hojinzs/github-symphony/pull/837) [`19c29db`](https://github.com/hojinzs/github-symphony/commit/19c29dbb3ef0229c1ac47b3105eb33db1ad3b4d6) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Prevent repository-root `.env` files from leaking into worker processes by launching workers from their run-scoped directory and limiting managed environment loading to the configured project source ([#810](https://github.com/hojinzs/github-symphony/issues/810)).

- [#845](https://github.com/hojinzs/github-symphony/pull/845) [`ed7b344`](https://github.com/hojinzs/github-symphony/commit/ed7b344bd2a2dbd26510ed9e7d295a6c6eb30398) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Let agents publish their assigned branch through the authenticated worker host before exit, while retaining fast-forward protection and abnormal-exit publication as a backstop ([#826](https://github.com/hojinzs/github-symphony/issues/826)).

- [#854](https://github.com/hojinzs/github-symphony/pull/854) [`530213c`](https://github.com/hojinzs/github-symphony/commit/530213c07eeb68923aa5f506deea15554274bcc9) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Forward the assigned branch and non-secret Symphony issue and repository context consistently to Codex, Claude, and custom agent children. Compatibility-mode custom runtimes now also strip inherited tracker and broker credentials; configure a dedicated runtime authentication variable instead ([#812](https://github.com/hojinzs/github-symphony/issues/812)).

- [#862](https://github.com/hojinzs/github-symphony/pull/862) [`33cdf2e`](https://github.com/hojinzs/github-symphony/commit/33cdf2eabdba3a84b79dbe92f94c386edb2df9e6) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Remove the obsolete repository-root environment doctor check now that projects are folder-addressed, and document the `project start --project-dir <path>` migration for [#851](https://github.com/hojinzs/github-symphony/issues/851).

- [#855](https://github.com/hojinzs/github-symphony/pull/855) [`d75d4c5`](https://github.com/hojinzs/github-symphony/commit/d75d4c57a9c25e7eaada11d7ece69246341f062a) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Remove the unused duplicate Claude Git credential helper while retaining the shared authenticated worker transport ([#839](https://github.com/hojinzs/github-symphony/issues/839)).

- [#827](https://github.com/hojinzs/github-symphony/pull/827) [`eedb876`](https://github.com/hojinzs/github-symphony/commit/eedb8765f0355c04b151a98b5463dd5e129dcbc5) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Inject tenant-scoped tracker credentials into worker host operations while preserving agent-child secret isolation, including broker URLs and token-cache paths, and document atomic Linear credential scope precedence ([#809](https://github.com/hojinzs/github-symphony/issues/809)).

- [#856](https://github.com/hojinzs/github-symphony/pull/856) [`f51cd3e`](https://github.com/hojinzs/github-symphony/commit/f51cd3ea89b818c55a9d25cdc6998b4587f8ccc7) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Stage host Docker CLI plugins into isolated Codex and Claude child homes without exposing Docker registry credentials, so worker agents can resolve user-level Compose installations ([#825](https://github.com/hojinzs/github-symphony/issues/825)).

- [#820](https://github.com/hojinzs/github-symphony/pull/820) [`af7585b`](https://github.com/hojinzs/github-symphony/commit/af7585b2b33582388ada9efec15c1d0eac573d80) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Verify a live orchestrator owner's project-lock process identity before protecting persisted runs, preventing PID reuse from preserving stale ownership ([#647](https://github.com/hojinzs/github-symphony/issues/647)).

## 1.1.0

### Minor Changes

- [#798](https://github.com/hojinzs/github-symphony/pull/798) [`3f8f015`](https://github.com/hojinzs/github-symphony/commit/3f8f015890fc31d7165fc0784a454054917a8ca9) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Isolate `runtime.kind: custom` child credentials and GitHub CLI home state by default, forwarding only explicitly declared runtime authentication inputs. [#778](https://github.com/hojinzs/github-symphony/issues/778)

### Patch Changes

- [#803](https://github.com/hojinzs/github-symphony/pull/803) [`0bf56d1`](https://github.com/hojinzs/github-symphony/commit/0bf56d188bf1ecebff4fc323d9e081ee0463ee04) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Fairly prioritize overdue retry reservations during orchestrator capacity contention so each retry gets a turn without consuming its failure budget or retry backoff. ([#703](https://github.com/hojinzs/github-symphony/issues/703))

- [#801](https://github.com/hojinzs/github-symphony/pull/801) [`9a28703`](https://github.com/hojinzs/github-symphony/commit/9a28703b9c358014b2c7f594f206545f0a5c7339) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Preserve bounded finalization retries when a completed run's canonical tracker item disappears, including Docker E2E coverage for the exhausted retry path ([#696](https://github.com/hojinzs/github-symphony/issues/696)).

- [#802](https://github.com/hojinzs/github-symphony/pull/802) [`734ca51`](https://github.com/hojinzs/github-symphony/commit/734ca51862fa5b688443ad27d330e5d4d0bd9a66) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Exit Codex workers with status `1` after controlled startup failures, including missing project configuration ([#779](https://github.com/hojinzs/github-symphony/issues/779)).

- [#799](https://github.com/hojinzs/github-symphony/pull/799) [`d37abe0`](https://github.com/hojinzs/github-symphony/commit/d37abe01e2316465e397ff70bc7331670c4bcd4b) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Retain issue worktrees with tracked or untracked edits that remain unpublished after successful host-side branch transport, and expose their recovery diagnostics.

## 1.0.0

### Major Changes

- [#793](https://github.com/hojinzs/github-symphony/pull/793) [`0253a70`](https://github.com/hojinzs/github-symphony/commit/0253a70563c11986ef0ca6e11de5388886c10458) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Reject removed flat `tracker.*` provider keys with the typed
  `workflow_deprecated_key` error. Move tracker-provider settings into
  `tracker.provider`; `gh-symphony doctor` supplies a copyable migration block.

### Minor Changes

- [#776](https://github.com/hojinzs/github-symphony/pull/776) [`12317f5`](https://github.com/hojinzs/github-symphony/commit/12317f530c67d38cc1a3b6ab6671b3ddb8dd3050) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Complete the Phase 1 agent-isolation boundary for [#700](https://github.com/hojinzs/github-symphony/issues/700) by keeping MCP subprocesses and tracker credentials host-side, isolating child HOME configuration, and pushing assigned branches through the worker after successful runs.

- [#791](https://github.com/hojinzs/github-symphony/pull/791) [`c1511e2`](https://github.com/hojinzs/github-symphony/commit/c1511e20cf720470f046560df5ffa9a60d76c9fc) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Confirm Linear tracker state between worker turns and use Linear issue branch names for dirty-workspace attribution. ([#781](https://github.com/hojinzs/github-symphony/issues/781))

### Patch Changes

- [#788](https://github.com/hojinzs/github-symphony/pull/788) [`f351084`](https://github.com/hojinzs/github-symphony/commit/f3510841e36b21d29fe5a459295d138bcea914cf) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Bound dirty-workspace recovery failures by the persisted failure retry budget and require an explicit tracker state change to re-arm exhausted issues ([#783](https://github.com/hojinzs/github-symphony/issues/783)).

- [#785](https://github.com/hojinzs/github-symphony/pull/785) [`74d5ede`](https://github.com/hojinzs/github-symphony/commit/74d5edec2642cea27ebf346242cf7c2d349b931f) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Preserve dirty recovery workspaces attributed by normalized `TEAM-123` branch or workpad identifiers for [#782](https://github.com/hojinzs/github-symphony/issues/782).

- [#795](https://github.com/hojinzs/github-symphony/pull/795) [`771179e`](https://github.com/hojinzs/github-symphony/commit/771179e08e863b1a3ba972a4a4c8073bc5f7123e) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Reject legacy embedded repository runtime metadata at `repo start` before it can create issue workspaces in the checkout ([#790](https://github.com/hojinzs/github-symphony/issues/790)).

- [#775](https://github.com/hojinzs/github-symphony/pull/775) [`b9f676d`](https://github.com/hojinzs/github-symphony/commit/b9f676db21b0b26ee87eebc2257b3fafc503d899) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Run tracker tools through host-owned runtime integrations with normalized issue context and frozen per-session contracts for [#673](https://github.com/hojinzs/github-symphony/issues/673).

- [#787](https://github.com/hojinzs/github-symphony/pull/787) [`2d341da`](https://github.com/hojinzs/github-symphony/commit/2d341da1624c66ca311e6c94a1a1695e8d82922f) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Fix [#784](https://github.com/hojinzs/github-symphony/issues/784) by routing `doctor --smoke` through the configured Linear tracker adapter without requiring a GitHub Project binding, including support for explicit identifiers such as `DEV-54`.

- [#786](https://github.com/hojinzs/github-symphony/pull/786) [`36a7afa`](https://github.com/hojinzs/github-symphony/commit/36a7afaaf201f3932c61fb50447f0e9218233576) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Preserve worker tracker-refresh diagnostics and keep turns running when state reads are permanently unsupported ([#780](https://github.com/hojinzs/github-symphony/issues/780)).

- [#771](https://github.com/hojinzs/github-symphony/pull/771) [`a9d32e7`](https://github.com/hojinzs/github-symphony/commit/a9d32e74b849724b50ce8813c3007a12f8dbce0e) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Stop a worker before its next turn when a refreshed tracker snapshot shows the issue is no longer dispatchable or no longer satisfies `required_labels` ([#722](https://github.com/hojinzs/github-symphony/issues/722)).

## 0.17.0

### Minor Changes

- [#755](https://github.com/hojinzs/github-symphony/pull/755) [`9f61b43`](https://github.com/hojinzs/github-symphony/commit/9f61b43e1e91855425ae9dd3bb208a3bddb6d421) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Apply required-label routing checks throughout orchestrator dispatch, retry, and reconciliation, with explainable cancellation reasons for [#721](https://github.com/hojinzs/github-symphony/issues/721).

### Patch Changes

- [#754](https://github.com/hojinzs/github-symphony/pull/754) [`c549d08`](https://github.com/hojinzs/github-symphony/commit/c549d0809fabe9a2e0881305322263608fae63a6) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Document host-side GitHub and Linear tracker tools, their execution-context and credential boundaries, and Docker verification for [#732](https://github.com/hojinzs/github-symphony/issues/732).

- [#768](https://github.com/hojinzs/github-symphony/pull/768) [`188eb24`](https://github.com/hojinzs/github-symphony/commit/188eb2476498e50b8cb029c76ab0c4953d72d046) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Warn in `workflow validate` and `doctor` when ignored per-state concurrency entries cannot take effect ([#767](https://github.com/hojinzs/github-symphony/issues/767)).

- [#761](https://github.com/hojinzs/github-symphony/pull/761) [`026916b`](https://github.com/hojinzs/github-symphony/commit/026916b752ce26a2c36134d10ac55d5d53554bf9) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Support `server.port` workflow configuration and the `--port` HTTP CLI alias for [#751](https://github.com/hojinzs/github-symphony/issues/751).

## 0.16.0

### Minor Changes

- [#734](https://github.com/hojinzs/github-symphony/pull/734) [`acff4c8`](https://github.com/hojinzs/github-symphony/commit/acff4c854febb5f370fa0d7ad0806c51974ad90a) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Validate Linear and file tracker provider configuration, document adapter lifecycle defaults, and preserve deprecated flat tracker keys as compatibility aliases ([#709](https://github.com/hojinzs/github-symphony/issues/709)).

### Patch Changes

- [#746](https://github.com/hojinzs/github-symphony/pull/746) [`4331f02`](https://github.com/hojinzs/github-symphony/commit/4331f0239554c74e9ece4299e47d9fdb4a69ec0c) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Advertise Codex's experimental API capability when worker sessions use dynamic tools, allowing compatible app-server instances to accept `thread/start`.

- [#763](https://github.com/hojinzs/github-symphony/pull/763) [`f8e746c`](https://github.com/hojinzs/github-symphony/commit/f8e746ce571ecc42db34470cd1858d9037a61f2e) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Report `seconds_running` as accumulated worker-session runtime, excluding retry gaps while retaining completed-session runtime across restarts ([#750](https://github.com/hojinzs/github-symphony/issues/750)). Retry records now freeze their completed-session boundary so retry scheduling does not extend that measurement.

- [#756](https://github.com/hojinzs/github-symphony/pull/756) [`50e7313`](https://github.com/hojinzs/github-symphony/commit/50e7313d2c355a3f8e407332b10f75f741d5c5e1) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Emit structured retry scheduling events and expose retry attempt and error details in status snapshots ([#749](https://github.com/hojinzs/github-symphony/issues/749)).

- [#757](https://github.com/hojinzs/github-symphony/pull/757) [`a77cc34`](https://github.com/hojinzs/github-symphony/commit/a77cc34cc3fa382e05a52d08c83c13958ad1af86) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Expose tracker issue URLs on active and retrying control-plane run rows for [#748](https://github.com/hojinzs/github-symphony/issues/748).

- [#753](https://github.com/hojinzs/github-symphony/pull/753) [`042e906`](https://github.com/hojinzs/github-symphony/commit/042e906468d80aff6e92b35799ea4bdb19cf0099) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Restore host-side dynamic-tool GitHub rate-limit protection and publish tool rate-limit updates to worker observability ([#744](https://github.com/hojinzs/github-symphony/issues/744)).

- [#738](https://github.com/hojinzs/github-symphony/pull/738) [`753bf95`](https://github.com/hojinzs/github-symphony/commit/753bf95da8f7891f41d678491fb934c323bd882d) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Make Codex turn timeouts measure app-server silence rather than total runtime, and reject unsupported approval policies before they can stall a worker session ([#658](https://github.com/hojinzs/github-symphony/issues/658)).

  Workflows that set `codex.approval_policy` to `on-request` or `untrusted` must change it to `never` or remove the setting before upgrading.

- [#740](https://github.com/hojinzs/github-symphony/pull/740) [`c549379`](https://github.com/hojinzs/github-symphony/commit/c5493791ecf7425707fbd33d527dbf66e5be9e16) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Normalize `workspace.root` paths, keep command and hook strings opaque, and allow prompt-only WORKFLOW.md files ([#668](https://github.com/hojinzs/github-symphony/issues/668)).

- [#764](https://github.com/hojinzs/github-symphony/pull/764) [`0e85d8a`](https://github.com/hojinzs/github-symphony/commit/0e85d8ac062673fa2c06e200fc35a0932ff1df45) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Generate provider-form tracker configuration in new workflows and document migration from deprecated flat tracker keys ([#710](https://github.com/hojinzs/github-symphony/issues/710)).

- [#752](https://github.com/hojinzs/github-symphony/pull/752) [`45bb54e`](https://github.com/hojinzs/github-symphony/commit/45bb54e9cfa33e93a7d2782621fd20c307f11610) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Normalize per-state concurrency limit keys and ignore invalid overrides so `max_concurrent_agents_by_state` caps apply reliably ([#659](https://github.com/hojinzs/github-symphony/issues/659)).

- [#745](https://github.com/hojinzs/github-symphony/pull/745) [`daf66cc`](https://github.com/hojinzs/github-symphony/commit/daf66cc85c43cd3c9c51ced1af79487112cac64d) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Normalize GitHub and Linear tracker labels and timestamps, map Linear no-priority values to `null`, and fail explicitly when tracker pagination loses integrity ([#726](https://github.com/hojinzs/github-symphony/issues/726)).

- [#747](https://github.com/hojinzs/github-symphony/pull/747) [`8e635ef`](https://github.com/hojinzs/github-symphony/commit/8e635ef0e620f8ae51d88ae8457e245fff813c44) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Correct dispatch ordering for equal-priority candidates whose creation timestamps use different timezone offsets. ([#727](https://github.com/hojinzs/github-symphony/issues/727))

## 0.15.0

### Minor Changes

- [#714](https://github.com/hojinzs/github-symphony/pull/714) [`1d69b18`](https://github.com/hojinzs/github-symphony/commit/1d69b18494a4c296e762f3c8c10186494faf9394) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Move blocker eligibility into GitHub and Linear tracker-derived dispatchability, so orchestration scheduling and explain output consume adapter-provided reasons ([#663](https://github.com/hojinzs/github-symphony/issues/663)).

- [#728](https://github.com/hojinzs/github-symphony/pull/728) [`2520c90`](https://github.com/hojinzs/github-symphony/commit/2520c90aa75f0ef1163277235071756297c3e67a) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Add GitHub Project provider validation, documented lifecycle defaults, and copyable deprecated flat-key migration diagnostics for [#708](https://github.com/hojinzs/github-symphony/issues/708).

- [#735](https://github.com/hojinzs/github-symphony/pull/735) [`d270fe7`](https://github.com/hojinzs/github-symphony/commit/d270fe7116f00a436c503f8437168776341bba06) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Execute Codex provider-native dynamic tools in the Symphony host with issue-scoped context instead of agent-owned MCP subprocesses ([#730](https://github.com/hojinzs/github-symphony/issues/730)).

- [#742](https://github.com/hojinzs/github-symphony/pull/742) [`dfa1afd`](https://github.com/hojinzs/github-symphony/commit/dfa1afd61d11ac48ddce5333503ad7d4073c422b) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Enable Claude host-side MCP over a loopback HTTP/SSE endpoint with an ephemeral session capability, keeping adapter credentials out of generated `mcp.json` ([#731](https://github.com/hojinzs/github-symphony/issues/731)).

- [#724](https://github.com/hojinzs/github-symphony/pull/724) [`73b5561`](https://github.com/hojinzs/github-symphony/commit/73b556199383dad5a244be8ead95bb6f25340ae0) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Add normalized workflow required-label routing for [#720](https://github.com/hojinzs/github-symphony/issues/720).

### Patch Changes

- [#741](https://github.com/hojinzs/github-symphony/pull/741) [`628528d`](https://github.com/hojinzs/github-symphony/commit/628528d81a23225ac95f21015f0eaff86204993a) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Honor Symphony turn/read timeouts and `agent.max_turns` for Claude print-mode workers, including session-resumed continuation turns. ([#677](https://github.com/hojinzs/github-symphony/issues/677))

- [#736](https://github.com/hojinzs/github-symphony/pull/736) [`51f28ee`](https://github.com/hojinzs/github-symphony/commit/51f28ee9d04573cb099da11f18769b53ba3b110e) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Document the complete workflow template variable reference for [#675](https://github.com/hojinzs/github-symphony/issues/675).

- [#729](https://github.com/hojinzs/github-symphony/pull/729) [`6a987fb`](https://github.com/hojinzs/github-symphony/commit/6a987fbe1f613ab4250af13308e4499162692248) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Normalize workflow pickup labels consistently (case- and surrounding-whitespace-insensitive) and provide shared tracker timestamp normalization helpers for [#725](https://github.com/hojinzs/github-symphony/issues/725).

## 0.14.0

### Minor Changes

- [#695](https://github.com/hojinzs/github-symphony/pull/695) [`13094cc`](https://github.com/hojinzs/github-symphony/commit/13094ccafde1e659945b8e63e030e5c0bbc41d79) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Add collision-resistant workspace keys with legacy workspace reuse for [#666](https://github.com/hojinzs/github-symphony/issues/666).

- [#701](https://github.com/hojinzs/github-symphony/pull/701) [`2353c05`](https://github.com/hojinzs/github-symphony/commit/2353c0538b7dd0212ff1480886efa925f20c7860) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Keep raw GitHub tracker-token aliases out of Codex and Claude coding-agent
  environments, and prevent Claude-generated MCP configuration from storing them.
  This implements the Phase 1a boundary from [#672](https://github.com/hojinzs/github-symphony/issues/672) while retaining the existing
  GitHub broker compatibility path.

- [#711](https://github.com/hojinzs/github-symphony/pull/711) [`36d5c86`](https://github.com/hojinzs/github-symphony/commit/36d5c864da0e6f6358fde8677d7b798e68fa2c0d) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Normalize deprecated flat tracker settings into adapter-owned provider configuration while preserving compatibility lifecycle defaults until tracker adapters implement `defaultLifecycle()`. `active_states` and `terminal_states` must be YAML lists; comma-separated strings are rejected. Linear-specific provider validation now belongs to adapters and is not implemented in this release ([#707](https://github.com/hojinzs/github-symphony/issues/707)).

### Patch Changes

- [#698](https://github.com/hojinzs/github-symphony/pull/698) [`0b7fb0f`](https://github.com/hojinzs/github-symphony/commit/0b7fb0f8e83d70d663e01e2f3f830644f42cb7d4) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Conservatively collect detached worktree-cache agent branches only after their commits are reachable from an origin tracking ref, preserving unpushed work.

- [#717](https://github.com/hojinzs/github-symphony/pull/717) [`bda568b`](https://github.com/hojinzs/github-symphony/commit/bda568b36eafb8720140295ed6a11891e5e56e99) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Make workspace creation and run hooks abort their corresponding attempt on failure, rerun attempt hooks on retries, and bound hook diagnostics. ([#655](https://github.com/hojinzs/github-symphony/issues/655))

- [#719](https://github.com/hojinzs/github-symphony/pull/719) [`f9abd15`](https://github.com/hojinzs/github-symphony/commit/f9abd1506802b1687ddf85a78e5b54a133ecc2dc) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Make `repo init` register explicit configuration directories so `repo start` selects the initialized repository ([#715](https://github.com/hojinzs/github-symphony/issues/715)).

## 0.13.1

### Patch Changes

- [#712](https://github.com/hojinzs/github-symphony/pull/712) [`9ec9223`](https://github.com/hojinzs/github-symphony/commit/9ec92233d72826553173bda4d404903a36586adb) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Classify abnormal worker exits after failed turns as failure retries with backoff and preserved diagnostics, fixing [#704](https://github.com/hojinzs/github-symphony/issues/704).

- [#706](https://github.com/hojinzs/github-symphony/pull/706) [`6915605`](https://github.com/hojinzs/github-symphony/commit/69156050366dc955c85904bf7b414762ad4e6cd1) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Validate configured repository and project workflows before startup, preserve reconciliation when a tracker adapter becomes unsupported, and honor `repo init --workflow-file` at runtime ([#670](https://github.com/hojinzs/github-symphony/issues/670)).

## 0.13.0

### Minor Changes

- [#646](https://github.com/hojinzs/github-symphony/pull/646) [`bc921e4`](https://github.com/hojinzs/github-symphony/commit/bc921e453cc16d95736cdd8271b3d0d62f39d196) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Add host-global `gh-symphony instances` discovery with lifecycle status, endpoint, phase, and daemon lock-safe PID handling ([#486](https://github.com/hojinzs/github-symphony/issues/486)).

- [#705](https://github.com/hojinzs/github-symphony/pull/705) [`e33afbc`](https://github.com/hojinzs/github-symphony/commit/e33afbcd37e82bc12ce2ed8850982b9da1b6fffd) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Refactor tracker integration so provider-native references and GitHub linked PR
  canonicalization stay behind tracker-adapter hooks ([#665](https://github.com/hojinzs/github-symphony/issues/665)).

### Patch Changes

- [#683](https://github.com/hojinzs/github-symphony/pull/683) [`0265fb4`](https://github.com/hojinzs/github-symphony/commit/0265fb4e889d4b632df85044206c51a2b932ca3e) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Fix [#653](https://github.com/hojinzs/github-symphony/issues/653) by refreshing only the canonical tracker item before retry dispatch, cleaning terminal retry workspaces, and requeueing refresh or capacity failures safely.

## 0.12.0

### Minor Changes

- [#690](https://github.com/hojinzs/github-symphony/pull/690) [`de8c001`](https://github.com/hojinzs/github-symphony/commit/de8c00120cfdba2a9c68bf67f225b8ae1a92c9e4) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Gate orchestration dispatch on tracker-provided issue eligibility and show ineligibility reasons in explain output ([#686](https://github.com/hojinzs/github-symphony/issues/686)).

- [#697](https://github.com/hojinzs/github-symphony/pull/697) [`931b13e`](https://github.com/hojinzs/github-symphony/commit/931b13ee130c894c046b8b6948c253e047fac649) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Expose GitHub Project dispatch eligibility for unassigned, out-of-scope, label-ineligible, and fork pull request items with explainable reasons ([#687](https://github.com/hojinzs/github-symphony/issues/687)). The GitHub eligibility event is now `tracker-dispatchability-derived`, retaining assignment/scope context and a reason breakdown; fork PR Project items are reported as non-dispatchable instead of degrading project status.

- [#699](https://github.com/hojinzs/github-symphony/pull/699) [`32f17d1`](https://github.com/hojinzs/github-symphony/commit/32f17d100820c54fcadfa115d257053f80dfa1f8) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Return unassigned Linear candidates with locally derived dispatch eligibility and allow file fixtures to model non-dispatchable issues. ([#688](https://github.com/hojinzs/github-symphony/issues/688))

- [#691](https://github.com/hojinzs/github-symphony/pull/691) [`c2686df`](https://github.com/hojinzs/github-symphony/commit/c2686df05f7f84aa5e75cd2b4c75fdb33672f69e) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Reject invalid WORKFLOW.md front matter before runtime execution with typed
  diagnostics for workflow validation errors ([#667](https://github.com/hojinzs/github-symphony/issues/667)).

### Patch Changes

- [#640](https://github.com/hojinzs/github-symphony/pull/640) [`7a8441d`](https://github.com/hojinzs/github-symphony/commit/7a8441d544b0f2decc009d078bf3e9c80010949e) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Clean retained workspaces after their GitHub Project items enter terminal states without requiring an orchestrator restart ([#627](https://github.com/hojinzs/github-symphony/issues/627)).

- [#680](https://github.com/hojinzs/github-symphony/pull/680) [`d4540e3`](https://github.com/hojinzs/github-symphony/commit/d4540e37bfbe10a418a4e13b22a84796a480aee0) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Fix [#657](https://github.com/hojinzs/github-symphony/issues/657) by failing Codex worker turns immediately when the app-server exits, bounding protocol lines, and sending the rendered prompt once.

- [#685](https://github.com/hojinzs/github-symphony/pull/685) [`0b349eb`](https://github.com/hojinzs/github-symphony/commit/0b349ebfef517b23d2f75c2c4765bf29f819cc0a) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Isolate failed orchestrator retry restarts so a poison-pill workspace failure is retried with backoff without aborting reconciliation for other runs ([#656](https://github.com/hojinzs/github-symphony/issues/656)).

- [#694](https://github.com/hojinzs/github-symphony/pull/694) [`187a6db`](https://github.com/hojinzs/github-symphony/commit/187a6db652bde57264587cd2c402249d3e579008) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Return complete normalized GitHub Project issue snapshots after ID refreshes, including routing fields and assignees ([#662](https://github.com/hojinzs/github-symphony/issues/662)).

- [#643](https://github.com/hojinzs/github-symphony/pull/643) [`bb95b0b`](https://github.com/hojinzs/github-symphony/commit/bb95b0b6e3d212855492b840218bd14bea70c2eb) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Fix [#639](https://github.com/hojinzs/github-symphony/issues/639) by preserving live foreign workers during reconciliation while allowing dead-owner and legacy runs to recover safely.

- [#644](https://github.com/hojinzs/github-symphony/pull/644) [`944a095`](https://github.com/hojinzs/github-symphony/commit/944a0956238640abf4f9f1b8fd96d448941b81e5) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Expose the applied `WORKFLOW.md` revision in status and dispatch events, and
  document next-tick reload behavior and the intentional filesystem-watch
  divergence for [#626](https://github.com/hojinzs/github-symphony/issues/626).

- [#682](https://github.com/hojinzs/github-symphony/pull/682) [`7fc36dc`](https://github.com/hojinzs/github-symphony/commit/7fc36dce8bd86d9e820bd5997204d4e52319c8c6) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Render the persisted retry attempt in workflow prompts and reset continuation attempts to 1 ([#654](https://github.com/hojinzs/github-symphony/issues/654)).

- [#693](https://github.com/hojinzs/github-symphony/pull/693) [`17f158e`](https://github.com/hojinzs/github-symphony/commit/17f158e245dce84b26f38fc3e71221a2a1b6dbe2) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Isolate Docker E2E Compose projects per worktree to allow concurrent test runs without container, network, volume, or image collisions. ([#692](https://github.com/hojinzs/github-symphony/issues/692))

## 0.11.1

### Patch Changes

- [#637](https://github.com/hojinzs/github-symphony/pull/637) [`5cfa036`](https://github.com/hojinzs/github-symphony/commit/5cfa036b4fb1a40cb95fb709a94418e59d202550) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Fix [#634](https://github.com/hojinzs/github-symphony/issues/634) by forwarding Linear runtime credentials to built-in MCP servers and sending API keys as raw Authorization values.

- [#638](https://github.com/hojinzs/github-symphony/pull/638) [`7b3598d`](https://github.com/hojinzs/github-symphony/commit/7b3598da0d39e38896da4527efdad15cb5e63e69) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Map subpath-hosted GHES GraphQL endpoints to their `/api/v3` REST base URL ([#602](https://github.com/hojinzs/github-symphony/issues/602)).

- [#633](https://github.com/hojinzs/github-symphony/pull/633) [`0e6139a`](https://github.com/hojinzs/github-symphony/commit/0e6139ad44b63a71d85dd99bcce697656566ba0e) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Expose standalone `project` commands and supported `project start` runtime flags in CLI help, reject misspelled runtime options, and clarify the `--assigned-only` migration guidance for [#625](https://github.com/hojinzs/github-symphony/issues/625).

- [#636](https://github.com/hojinzs/github-symphony/pull/636) [`7f61a70`](https://github.com/hojinzs/github-symphony/commit/7f61a7002226e2a33c22524e71e706702ae952b9) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Keep standalone project-start serialization intact while an operator confirms an overlapping mapping ([#607](https://github.com/hojinzs/github-symphony/issues/607)).

- [#642](https://github.com/hojinzs/github-symphony/pull/642) [`610a98e`](https://github.com/hojinzs/github-symphony/commit/610a98e19336d7c9737df2fb5ea45a8cea271619) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Keep reconciliation dispatching healthy issues when a restarted run fails to start ([#606](https://github.com/hojinzs/github-symphony/issues/606)).

## 0.11.0

### Minor Changes

- [#621](https://github.com/hojinzs/github-symphony/pull/621) [`0f74f79`](https://github.com/hojinzs/github-symphony/commit/0f74f79a2b2b0365349d562eeec222f210577ff9) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Honor repo-embedded `workspace.root` for issue workspaces, default to a dedicated root, keep repository checkout metadata separate, and preserve shutdown access with safe migration guidance for legacy project records ([#599](https://github.com/hojinzs/github-symphony/issues/599)).

### Patch Changes

- [#620](https://github.com/hojinzs/github-symphony/pull/620) [`604f70c`](https://github.com/hojinzs/github-symphony/commit/604f70c17a549c2ca7a1d196c823d7e6c56c29d1) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Fix [#615](https://github.com/hojinzs/github-symphony/issues/615) by deriving Linear blockers from inverse `blocks` relations and enabling Todo blocker checks by default while preserving an explicit empty-list opt-out.

- [#628](https://github.com/hojinzs/github-symphony/pull/628) [`b90c6f7`](https://github.com/hojinzs/github-symphony/commit/b90c6f72fa94623d62b9a4fd80dbe160f3904e55) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Prefer a registered standalone project in the current directory for `doctor` and live `workflow preview` diagnostics before falling back to `activeProject` ([#619](https://github.com/hojinzs/github-symphony/issues/619)).

- [#622](https://github.com/hojinzs/github-symphony/pull/622) [`cbdcdcc`](https://github.com/hojinzs/github-symphony/commit/cbdcdcc13a300619bb0ee7c17c85614850148b0d) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Expose normalized workflow execution phases to prompt templates and document how `planning_states` drives prompt policy for [#614](https://github.com/hojinzs/github-symphony/issues/614).

## 0.10.1

### Patch Changes

- [#629](https://github.com/hojinzs/github-symphony/pull/629) [`2b50648`](https://github.com/hojinzs/github-symphony/commit/2b50648a93a8468ee2ca456098a83b9f0786109a) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Fix [#613](https://github.com/hojinzs/github-symphony/issues/613) by publishing the built-in MCP server and Git credential helper runtime entry points.

- [#623](https://github.com/hojinzs/github-symphony/pull/623) [`30bc1f0`](https://github.com/hojinzs/github-symphony/commit/30bc1f0dea6d45961f77b5f4b8a7c1fa931e61a5) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Bound unknown tracker finalization deferrals and persist diagnostic run events so completed workers cannot remain pinned indefinitely ([#611](https://github.com/hojinzs/github-symphony/issues/611)).

## 0.10.0

### Minor Changes

- [#616](https://github.com/hojinzs/github-symphony/pull/616) [`d09e94d`](https://github.com/hojinzs/github-symphony/commit/d09e94d8aab97c432a8f096f4802274fedb00713) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Add resilient global bare-cache fallback, heartbeat protection, and cache status/prune diagnostics for [#588](https://github.com/hojinzs/github-symphony/issues/588).

- [#610](https://github.com/hojinzs/github-symphony/pull/610) [`4840d02`](https://github.com/hojinzs/github-symphony/commit/4840d02a8d3f206c0040525e626f9cef8313c4a8) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Document the completed standalone project lifecycle and folder-addressed CLI delivered for [#561](https://github.com/hojinzs/github-symphony/issues/561).

### Patch Changes

- [#605](https://github.com/hojinzs/github-symphony/pull/605) [`be9e533`](https://github.com/hojinzs/github-symphony/commit/be9e5338df2050f0066767d3ce01a3c42c735f5f) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Preserve successful API-side lifecycle completion when convergence follows unchanged local turns: the worker confirms canonical tracker state at turn boundaries and the convergence threshold, while the orchestrator protects only confirmed non-active completion that remains non-active at finalization and defers classification when that final read is unavailable ([#576](https://github.com/hojinzs/github-symphony/issues/576)). Canonical reads may consume live provider requests; active-state comments and PR updates remain governed by the local convergence counter.

- [#617](https://github.com/hojinzs/github-symphony/pull/617) [`b2d1f9c`](https://github.com/hojinzs/github-symphony/commit/b2d1f9c0505df5131562ff4c8680bbee0dd28c43) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Reject relative standalone project directories and avoid retaining plaintext workflow environment values in cache metadata ([#591](https://github.com/hojinzs/github-symphony/issues/591)).

- [#609](https://github.com/hojinzs/github-symphony/pull/609) [`f2a8a4f`](https://github.com/hojinzs/github-symphony/commit/f2a8a4f0734d28d0a2a43e912e1d5c6977d37bf0) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Prevent issue [#578](https://github.com/hojinzs/github-symphony/issues/578)'s stale active Project items from repeatedly dispatching after the source issue closes or a linked pull request merges by reconciling them to the workflow terminal state.

- [#618](https://github.com/hojinzs/github-symphony/pull/618) [`c5e8195`](https://github.com/hojinzs/github-symphony/commit/c5e8195ad78360bb21d76b42612a19bbd71ca065) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Fix [#589](https://github.com/hojinzs/github-symphony/issues/589) by resolving the active standalone project for multi-project `doctor` and `workflow preview` diagnostics, with standalone-specific selection guidance.

- [#608](https://github.com/hojinzs/github-symphony/pull/608) [`b4c5aae`](https://github.com/hojinzs/github-symphony/commit/b4c5aae97627ad9f68f10a2c0b0017c393227615) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Install a Land skill that completes already-merged pull requests before pre-flight or failure classification, preventing their issues from returning to Ready ([#577](https://github.com/hojinzs/github-symphony/issues/577)).

## 0.9.0

### Minor Changes

- [#601](https://github.com/hojinzs/github-symphony/pull/601) [`d84ab00`](https://github.com/hojinzs/github-symphony/commit/d84ab00ebd0397726f6cfc04d229789e3b3021b0) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Fix defects found while validating the standalone project model end to end:
  - GitHub Project tracker now honors `tracker.pickup_labels`. Label-disjoint projects that
    share one repository previously dispatched each other's issues despite those labels being
    intended to keep project mappings disjoint.
  - The shared bare-clone cache re-points `origin` and refetches when a project's clone URL
    changes, instead of serving the previously cached remote forever.
  - An explicit `--config <dir>` is exported to the environment so the bare-clone cache and
    spawned workers use the same directory as the rest of the CLI state.
  - The standalone shadow warning reads the shared bare cache instead of the process working
    directory, so it names the repository that actually commits a `WORKFLOW.md` rather than
    whichever directory the CLI was started from.
  - `gh-symphony doctor` validates the folder-addressed project `WORKFLOW.md` for standalone
    projects instead of reporting the repository root file as missing.
  - Standalone projects create issue workspaces under their `workspace.root` (spec 9.1), resolved
    relative to the project folder and defaulting to `<project-dir>/.runtime/workspaces`, instead of
    inside the runtime state directory. Repo-embedded projects are unchanged.
  - **Breaking (unreleased standalone surface):** `gh-symphony project add` is removed. `project
start|status|stop` now address the project folder itself — the working directory by default, or
    `--project-dir <path>` — and derive the runtime configuration from its `WORKFLOW.md` on every
    start, so an edited workflow no longer needs re-registration and no active-project state decides
    which project runs. Tracker-mapping overlap is validated at start instead of at registration, and
    an overlap with an already running project is refused outright.
  - `WORKFLOW.md` accepts `repository.clone_url` to override the derived clone URL for mirrors,
    Enterprise hosts, or local paths.

### Patch Changes

- [#603](https://github.com/hojinzs/github-symphony/pull/603) [`43aa6dc`](https://github.com/hojinzs/github-symphony/commit/43aa6dc09e3b5ce8bbbb0854825bd800854d48e0) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Prevent a failed issue checkout from aborting the remaining dispatch candidates in the same orchestrator tick, and retain retry diagnostics for the failed issue ([#579](https://github.com/hojinzs/github-symphony/issues/579)).

- [#597](https://github.com/hojinzs/github-symphony/pull/597) [`c5493f7`](https://github.com/hojinzs/github-symphony/commit/c5493f7668cb9ee9f2c14b72d13a1d6c9ad9dff7) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Map GitHub Enterprise Server GraphQL endpoints to the correct REST API base for authenticated-user and issue-comment requests ([#497](https://github.com/hojinzs/github-symphony/issues/497)).

## 0.8.0

### Minor Changes

- [#595](https://github.com/hojinzs/github-symphony/pull/595) [`3fa7733`](https://github.com/hojinzs/github-symphony/commit/3fa773369fddceb025f8dfb3c8338fad7fdb9607) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Add standalone project lifecycle coverage, including project-scoped `.env`,
  MCP, worktree, and branch isolation for CLI users. ([#570](https://github.com/hojinzs/github-symphony/issues/570))

### Patch Changes

- [#590](https://github.com/hojinzs/github-symphony/pull/590) [`665039d`](https://github.com/hojinzs/github-symphony/commit/665039dd8d4a3484d9c69f9fb5a7fb52d4bc7659) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Populate `worktree-cache` project workspaces from the shared clone cache with project-scoped branches, including safe worktree cleanup. ([#565](https://github.com/hojinzs/github-symphony/issues/565))

- [#594](https://github.com/hojinzs/github-symphony/pull/594) [`77b52f9`](https://github.com/hojinzs/github-symphony/commit/77b52f9a82b28d6448b435c838b3dcbaa8cab4c8) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Inject layered global and project skills into each worker worktree attempt ([#567](https://github.com/hojinzs/github-symphony/issues/567)).

- [#587](https://github.com/hojinzs/github-symphony/pull/587) [`f34a881`](https://github.com/hojinzs/github-symphony/commit/f34a881a512535f1081e874b25c2b76d9cc589b4) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Add standalone project registration and project-directory daemon startup for [#569](https://github.com/hojinzs/github-symphony/issues/569).

## 0.7.14

### Patch Changes

- [#584](https://github.com/hojinzs/github-symphony/pull/584) [`2d8ed18`](https://github.com/hojinzs/github-symphony/commit/2d8ed183d910d4371dbf502f022b0624c71ab7f5) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Reuse a locked global bare repository cache for new issue workspaces, with 60-second fetch freshness and missing-ref refreshes. ([#564](https://github.com/hojinzs/github-symphony/issues/564))

- [#581](https://github.com/hojinzs/github-symphony/pull/581) [`262b8bf`](https://github.com/hojinzs/github-symphony/commit/262b8bfeaf33afd10556c4b51aa805287441e35c) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Validate standalone project configuration consistently when CLI-managed projects are loaded or saved, including [#562](https://github.com/hojinzs/github-symphony/issues/562) workflow-source defaults.

- [#586](https://github.com/hojinzs/github-symphony/pull/586) [`358c5d4`](https://github.com/hojinzs/github-symphony/commit/358c5d42388e2e5f60c209bf078f057f9204b8e9) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Compose layered MCP sidecars safely for Claude and Codex runtimes ([#568](https://github.com/hojinzs/github-symphony/issues/568)).

  When `runtime.isolation.trust_repo_config` is `false` (the default), Claude
  disables MCP auto-discovery to prevent untrusted repository commands from
  running. Move trusted user-wide servers to `~/.gh-symphony/mcp.json`, or set
  `runtime.isolation.trust_repo_config: true` to explicitly load a repository
  sidecar.

- [#583](https://github.com/hojinzs/github-symphony/pull/583) [`751212c`](https://github.com/hojinzs/github-symphony/commit/751212c0b2f2c3fce8c5f494137d77441ffdb501) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Resolve declared external workflow sources without loading repository policy, and surface a warning when an external workflow shadows the checkout `WORKFLOW.md` ([#563](https://github.com/hojinzs/github-symphony/issues/563)).

- [#585](https://github.com/hojinzs/github-symphony/pull/585) [`ca9eff2`](https://github.com/hojinzs/github-symphony/commit/ca9eff20cf0d47daebe14bf91d2f6a1f4a01d9b8) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Resolve standalone project workflow environment variables from the project's `.env` file ([#566](https://github.com/hojinzs/github-symphony/issues/566)).

## 0.7.13

### Patch Changes

- [#548](https://github.com/hojinzs/github-symphony/pull/548) [`1064dbe`](https://github.com/hojinzs/github-symphony/commit/1064dbe89a31e2ec3a43d01ab2e19992501fde06) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Recover advisory comment reconciliation safely from corrupt cache files and preserve entries without ETags ([#496](https://github.com/hojinzs/github-symphony/issues/496)).

- [#555](https://github.com/hojinzs/github-symphony/pull/555) [`8f59a9e`](https://github.com/hojinzs/github-symphony/commit/8f59a9e191e223e7c73ad4da20876aeb3a22d853) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Validate issue orchestration lifecycle transitions to expose invalid runtime state changes immediately ([#553](https://github.com/hojinzs/github-symphony/issues/553)).

- [#572](https://github.com/hojinzs/github-symphony/pull/572) [`9917f96`](https://github.com/hojinzs/github-symphony/commit/9917f96fcddf9cbef72b87b9f3bbd3a3dab5c5ba) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Use Claude stream-json results instead of stderr regex matching when a resumed session is rejected ([#554](https://github.com/hojinzs/github-symphony/issues/554)).

## 0.7.12

### Patch Changes

- [#573](https://github.com/hojinzs/github-symphony/pull/573) [`422c84a`](https://github.com/hojinzs/github-symphony/commit/422c84a1094ff4fe51b29f7d528f1159cd04e73c) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Use blobless worker checkouts and migrate legacy shallow workspaces so Land rebases retain a merge base ([#559](https://github.com/hojinzs/github-symphony/issues/559)).

## 0.7.11

### Patch Changes

- [#551](https://github.com/hojinzs/github-symphony/pull/551) [`e0c45e2`](https://github.com/hojinzs/github-symphony/commit/e0c45e2fac9bc398e537ae5fcbd0270f81e5f5d2) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Record GitHub comment mutation GraphQL costs in poll-cycle observability aggregates ([#492](https://github.com/hojinzs/github-symphony/issues/492)).

- [#550](https://github.com/hojinzs/github-symphony/pull/550) [`902ae09`](https://github.com/hojinzs/github-symphony/commit/902ae091204ff9ee22030507ab884b2b1d8f9f5b) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Safely refresh cached GitHub Project Status metadata after stale field or option IDs, and support Projects whose Status field falls beyond the first 20 fields ([#505](https://github.com/hojinzs/github-symphony/issues/505)).

- [#552](https://github.com/hojinzs/github-symphony/pull/552) [`396bacb`](https://github.com/hojinzs/github-symphony/commit/396bacbbbe61fe547356565936c56cfadff879dc) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Keep dispatching when a GitHub Project item is missing its configured Status, and report skipped tracker items without degrading the project tick. ([#549](https://github.com/hojinzs/github-symphony/issues/549))

- [#557](https://github.com/hojinzs/github-symphony/pull/557) [`303e4be`](https://github.com/hojinzs/github-symphony/commit/303e4be80a5588c3a5a6f8bb9de4d0d7d41cbf03) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Keep tracker-state transitions from blocking reconciliation while GitHub provider I/O waits for rate limits, and apply the transition queue backpressure limit per GitHub token ([#504](https://github.com/hojinzs/github-symphony/issues/504)).

- [#547](https://github.com/hojinzs/github-symphony/pull/547) [`bd5efd0`](https://github.com/hojinzs/github-symphony/commit/bd5efd0098e0e18a61c2c86cd46c4c9954a3a8f6) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Report daemon liveness accurately in `repo status`, including stale snapshot and adaptive polling status ([#546](https://github.com/hojinzs/github-symphony/issues/546)).

## 0.7.10

### Patch Changes

- [#542](https://github.com/hojinzs/github-symphony/pull/542) [`0b8482e`](https://github.com/hojinzs/github-symphony/commit/0b8482ec65abf77d5a0a16e75893b7ad101d346c) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Publish agent-authored status-transition comments from the orchestrator after confirmed tracker readback, with idempotent GitHub writes and durable failure diagnostics. ([#541](https://github.com/hojinzs/github-symphony/issues/541))

## 0.7.9

### Patch Changes

- [#533](https://github.com/hojinzs/github-symphony/pull/533) [`06c67cf`](https://github.com/hojinzs/github-symphony/commit/06c67cf9e4a008aaeb8c257a06506f377592c9c5) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Validate Codex approval and sandbox policy environment values and fail loudly on unknown values ([#530](https://github.com/hojinzs/github-symphony/issues/530)).

  For the current string-based `turn_sandbox_policy` setting, use the Codex app-server's `dangerFullAccess` value. The other app-server turn variants (`readOnly`, `externalSandbox`, and `workspaceWrite`) require structured fields that this setting cannot provide and are rejected rather than sent as incomplete payloads. The thread-level `thread_sandbox` values remain kebab-case (`read-only`, `workspace-write`, or `danger-full-access`).

## 0.7.8

### Patch Changes

- [#538](https://github.com/hojinzs/github-symphony/pull/538) [`401d44e`](https://github.com/hojinzs/github-symphony/commit/401d44ea1fd6e1e9fe6fce2d09f4fd465efe28e5) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Harden control-plane and dashboard HTTP responses with security headers, consistent UTF-8 content types, and sanitized request error logs ([#469](https://github.com/hojinzs/github-symphony/issues/469)).

- [`88578f2`](https://github.com/hojinzs/github-symphony/commit/88578f2e72f1c8835b975f62026239da1b541d78) - Post status transition comments before requesting the tracker transition so the reason survives reconciliation worker termination ([#530](https://github.com/hojinzs/github-symphony/issues/530)).

## 0.7.7

### Patch Changes

- [#535](https://github.com/hojinzs/github-symphony/pull/535) [`4ddcc26`](https://github.com/hojinzs/github-symphony/commit/4ddcc265d76e1947661525e8d839af03f623b9f1) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Bound convergence locks with a configurable TTL and record an expiration event so stale locks cannot permanently suppress an issue. ( hojinzs/github-symphony#529 )

- [#536](https://github.com/hojinzs/github-symphony/pull/536) [`39ea369`](https://github.com/hojinzs/github-symphony/commit/39ea369b0b5b42c7f633e4e3ffe689259405a51a) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Harden HTTP refresh input and Linear pagination for issue [#468](https://github.com/hojinzs/github-symphony/issues/468). As an explicit
  repository policy that diverges from the upstream configured-cadence behavior,
  workflow polling inputs are clamped to 1 second–5 minutes: smaller values run
  every second and larger values run every 5 minutes, while adaptive rate-limit
  backoff may still schedule a longer delay.

## 0.7.6

### Patch Changes

- [#532](https://github.com/hojinzs/github-symphony/pull/532) [`52e51cf`](https://github.com/hojinzs/github-symphony/commit/52e51cfbdb736b40f565b2293885fba3009214a8) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Classify reconciliation-canceled sessions separately from errors ([#452](https://github.com/hojinzs/github-symphony/issues/452)).

## 0.7.5

### Patch Changes

- [#534](https://github.com/hojinzs/github-symphony/pull/534) [`8a1285e`](https://github.com/hojinzs/github-symphony/commit/8a1285e5530bec8fd4212f42fba343100e1b0a5c) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Harden workspace path validation against traversal and symlink escapes across platforms (hojinzs/github-symphony#528).

- [#527](https://github.com/hojinzs/github-symphony/pull/527) [`2b1421a`](https://github.com/hojinzs/github-symphony/commit/2b1421a801e7fa73118bbcc617ff72b38134c2ff) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Protect `github_graphql` agent calls with shared GitHub GraphQL rate-limit guards and record measured request cost for issue [#481](https://github.com/hojinzs/github-symphony/issues/481).

- [#524](https://github.com/hojinzs/github-symphony/pull/524) [`fba1616`](https://github.com/hojinzs/github-symphony/commit/fba1616ec28cca69f40b0b3cb08e2cf3ff5fbf5b) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Serialize GitHub GraphQL rate-limit checks and recover from rate-limited responses with bounded retries for [#450](https://github.com/hojinzs/github-symphony/issues/450).

- [#525](https://github.com/hojinzs/github-symphony/pull/525) [`b5a417e`](https://github.com/hojinzs/github-symphony/commit/b5a417e0caed751fc02bfd4a52207671c5e610c9) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Bound Liquid prompt rendering resources and isolate untrusted issue bodies in worker prompts for [#449](https://github.com/hojinzs/github-symphony/issues/449).

- [#520](https://github.com/hojinzs/github-symphony/pull/520) [`ea5309a`](https://github.com/hojinzs/github-symphony/commit/ea5309a7967dfa897150d3616b932e5bd2319c11) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Redact free-form observability and doctor output secrets, including fine-grained GitHub PATs and URL-embedded credentials, for [#442](https://github.com/hojinzs/github-symphony/issues/442).

- [#531](https://github.com/hojinzs/github-symphony/pull/531) [`1cebb68`](https://github.com/hojinzs/github-symphony/commit/1cebb682f803c5dbf8f18e65468c6017fc325977) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Surface orchestrator hook and workspace cleanup failures, preserve cleanup-pending state when deletion fails, and guarantee project lock release during shutdown for [#451](https://github.com/hojinzs/github-symphony/issues/451).

## 0.7.4

### Patch Changes

- [#498](https://github.com/hojinzs/github-symphony/pull/498) [`e8bd944`](https://github.com/hojinzs/github-symphony/commit/e8bd944ddd9eb92ffbd8381679c336913460f29e) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Cache GitHub Project priority field definitions for the process lifetime to avoid repeated GraphQL requests on each listing cycle ([#479](https://github.com/hojinzs/github-symphony/issues/479)).

- [#518](https://github.com/hojinzs/github-symphony/pull/518) [`ea6d78a`](https://github.com/hojinzs/github-symphony/commit/ea6d78a6f921b4e42144786408f9399e57f111a0) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Prevent stale-run recovery from creating duplicate workers or leaving issue [#517](https://github.com/hojinzs/github-symphony/issues/517) runs falsely active, and make daemon/status process reconciliation safe across PID reuse and stale PID files.

- [#470](https://github.com/hojinzs/github-symphony/pull/470) [`252da2e`](https://github.com/hojinzs/github-symphony/commit/252da2e1bd69a3079318e899fd56bceba0b9cdfc) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Default HTTP servers to localhost, require bearer authentication for runtime APIs, and redact sensitive state fields for [#467](https://github.com/hojinzs/github-symphony/issues/467).

## 0.7.3

### Patch Changes

- [#515](https://github.com/hojinzs/github-symphony/pull/515) [`6e53e2a`](https://github.com/hojinzs/github-symphony/commit/6e53e2ad0fd77825f4029c98d6f0f2ed0f328f18) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Use GitHub Project V2 server-side terminal-state filtering while preserving exact unfiltered state lookups for custom workflow fields in [#475](https://github.com/hojinzs/github-symphony/issues/475).

- [#519](https://github.com/hojinzs/github-symphony/pull/519) [`1d0005b`](https://github.com/hojinzs/github-symphony/commit/1d0005b30e0ce1ab0f3be5f31c42c0a0ca099e38) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Report the GitHub authentication source used by CLI operations, aggregate failures across environment and `gh` credentials, and classify runtime authentication failures with typed errors for [#448](https://github.com/hojinzs/github-symphony/issues/448).

- [#514](https://github.com/hojinzs/github-symphony/pull/514) [`4034df7`](https://github.com/hojinzs/github-symphony/commit/4034df753eeac369515838a7e38946facc107b70) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Reuse each reconciliation cycle's project item snapshot for active-run state synchronization, removing the duplicate by-ID tracker lookup for [#478](https://github.com/hojinzs/github-symphony/issues/478).

## 0.7.2

### Patch Changes

- [#490](https://github.com/hojinzs/github-symphony/pull/490) [`97d0bcd`](https://github.com/hojinzs/github-symphony/commit/97d0bcdf4f29c9c69940141fc3987e84221ed33d) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Keep unrelated active workers running when targeted reconciliation narrows dispatch candidates for [#477](https://github.com/hojinzs/github-symphony/issues/477).

- [#500](https://github.com/hojinzs/github-symphony/pull/500) [`df99231`](https://github.com/hojinzs/github-symphony/commit/df9923171cf617c48863080fedb612a806fcf614) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Filter terminal GitHub Project items server-side during candidate polling to reduce pagination work.

## 0.7.1

### Patch Changes

- [#511](https://github.com/hojinzs/github-symphony/pull/511) [`3847eb9`](https://github.com/hojinzs/github-symphony/commit/3847eb98b4b349cd88cc4c273ec5cd237c976edf) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Remove the invalid `rateLimit` selection from GitHub GraphQL mutation documents (project item state transition, add/update issue comment). GitHub only defines `rateLimit` on the Query type, so every orchestrator-owned `Ready → In progress` transition failed schema validation with `Field 'rateLimit' doesn't exist on type 'Mutation'`. Mutation rate-limit telemetry now relies on the `x-ratelimit-*` response headers instead of an in-body field, and per-cycle GraphQL cost no longer counts a field-reported mutation cost.

## 0.7.0

### Minor Changes

- [#509](https://github.com/hojinzs/github-symphony/pull/509) [`49aa79f`](https://github.com/hojinzs/github-symphony/commit/49aa79faab85faf52360cc3ba83a7f1b6581e633) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Enforce issue identity at runtime ([#507](https://github.com/hojinzs/github-symphony/issues/507)). The engine now prepends an identity header binding every initial, continuation, and recovery turn to the run's issue regardless of the WORKFLOW.md template; workers fail closed at startup when the workspace origin, workspace key, or checked-out branch does not belong to the run's issue; codex events whose command cwd escapes the workspace boundary terminate the turn; dirty recovery workspaces whose branch or workpads belong to a different issue are quarantined (preserved under a `.quarantine-*` directory with a `recovery-quarantined` event) instead of being committed and pushed; and worker event logs append the untruncated event cwd so truncation can no longer fake a project-root working directory.

### Patch Changes

- [#509](https://github.com/hojinzs/github-symphony/pull/509) [`3d85cca`](https://github.com/hojinzs/github-symphony/commit/3d85ccadf81134f5a4b98048d9b9a657b6d4ffcf) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Forward run-scoped orchestrator context (`SYMPHONY_ORCHESTRATOR_URL`, `SYMPHONY_RUN_ID`, `SYMPHONY_ORCHESTRATOR_TOKEN`) through the Codex runtime plan so the agent-side `/gh-project` skill can authenticate tracker state reads and transition requests. The orchestrator injected these into the worker process since [#502](https://github.com/hojinzs/github-symphony/issues/502), but the codex app-server environment allowlist stripped them, so every run fail-closed on its first Project transition.

## 0.6.5

### Patch Changes

- [#502](https://github.com/hojinzs/github-symphony/pull/502) [`83ed23f`](https://github.com/hojinzs/github-symphony/commit/83ed23f97a30bf6ae42bcc92b23ba00bb08fc8f0) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Route GitHub Project state reads and transitions through a run-scoped orchestrator API with canonical-item readback, shared quota serialization, and transition telemetry ([#501](https://github.com/hojinzs/github-symphony/issues/501)).

## 0.6.4

### Patch Changes

- [#489](https://github.com/hojinzs/github-symphony/pull/489) [`b6e9a6d`](https://github.com/hojinzs/github-symphony/commit/b6e9a6d03ff6fdc33eacd9fe5dc6185fab6f7542) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Persist advisory comment identifiers and ETags for [#476](https://github.com/hojinzs/github-symphony/issues/476) so steady-state GitHub polling uses conditional REST requests instead of repeatedly paging issue comments.

## 0.6.3

### Patch Changes

- [#493](https://github.com/hojinzs/github-symphony/pull/493) [`5ffa19b`](https://github.com/hojinzs/github-symphony/commit/5ffa19b70d8c8ad89500f3c2b1db5ecad43124cc) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Reduce GitHub Project polling cost for [#473](https://github.com/hojinzs/github-symphony/issues/473) by omitting unused nested pull request label and assignee connections while retaining linked pull request identity and branch metadata.

## 0.6.2

### Patch Changes

- [#464](https://github.com/hojinzs/github-symphony/pull/464) [`41155b1`](https://github.com/hojinzs/github-symphony/commit/41155b19049a7da54f8b508fc37e6371dc17d6ec) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Surface corrupt file-tracker data, missing GitHub Project state metadata, and repeated invalid WORKFLOW.md reloads as observable errors instead of silent fallbacks for [#441](https://github.com/hojinzs/github-symphony/issues/441).

- [#466](https://github.com/hojinzs/github-symphony/pull/466) [`54709b7`](https://github.com/hojinzs/github-symphony/commit/54709b7f7908f60ddc2a98351d604d9c3bdf0e28) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Fence every worker turn with a short-lived orchestrator lease and fail closed when refresh availability is repeatedly lost for [#447](https://github.com/hojinzs/github-symphony/issues/447).

- [#488](https://github.com/hojinzs/github-symphony/pull/488) [`cd9e7ad`](https://github.com/hojinzs/github-symphony/commit/cd9e7ad78bd8b348ed7d5ea2d44f5d3541e66148) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Record GitHub GraphQL cost, remaining points, per-query breakdowns, and per-cycle totals in runtime tracker events for [#472](https://github.com/hojinzs/github-symphony/issues/472).

- [#462](https://github.com/hojinzs/github-symphony/pull/462) [`825c517`](https://github.com/hojinzs/github-symphony/commit/825c517355ce4dca8104580385859437671b84c7) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Reject non-HTTPS and private-network runtime fetch URLs, and restrict Linear GraphQL hosts, before sending credentials for [#444](https://github.com/hojinzs/github-symphony/issues/444).

- [#465](https://github.com/hojinzs/github-symphony/pull/465) [`d165c2a`](https://github.com/hojinzs/github-symphony/commit/d165c2a58c557d7969b4c181eb9ebe19d7bbcd8a) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Prevent duplicate orchestration and state loss with durable atomic writes, process-verified leases, and serialized CLI configuration updates for [#440](https://github.com/hojinzs/github-symphony/issues/440).

## 0.6.1

### Patch Changes

- [#460](https://github.com/hojinzs/github-symphony/pull/460) [`85ec441`](https://github.com/hojinzs/github-symphony/commit/85ec44100c2928822e11b9d1df5269eb50aeabef) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Generate WORKFLOW.md front matter through a YAML-safe serializer path so Linear tracker endpoint, project slug, and label input cannot inject sibling runtime configuration (fixes [#445](https://github.com/hojinzs/github-symphony/issues/445)).

- [#459](https://github.com/hojinzs/github-symphony/pull/459) [`e962d62`](https://github.com/hojinzs/github-symphony/commit/e962d62002b77dc7f9f2823c39e44ff8f9ea679f) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Harden token cache and Claude MCP runtime config writes for [#443](https://github.com/hojinzs/github-symphony/issues/443) by forcing secret files to `0600` and dedicated parent directories to `0700`.

## 0.6.0

### Minor Changes

- [#456](https://github.com/hojinzs/github-symphony/pull/456) [`b5492ef`](https://github.com/hojinzs/github-symphony/commit/b5492efb21ca8d3d126bd70977f86e48a8cf54a0) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Recover dirty issue workspaces after worker crashes by preserving git-status-based recovery context across retry restarts, fixing [#446](https://github.com/hojinzs/github-symphony/issues/446).

- [#455](https://github.com/hojinzs/github-symphony/pull/455) [`f8e78ef`](https://github.com/hojinzs/github-symphony/commit/f8e78ef4ad6687344c05a99b12707e71141a7a1b) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Scope orchestrator runtime state and inherited worker environments per project.
  Project runtime files now live under project-specific `.runtime` directories
  with owner-only permissions, and worker/hook processes no longer inherit
  unscoped host secrets such as `GITHUB_GRAPHQL_TOKEN` by default. Fixes [#439](https://github.com/hojinzs/github-symphony/issues/439).

### Patch Changes

- [#458](https://github.com/hojinzs/github-symphony/pull/458) [`cf7d19f`](https://github.com/hojinzs/github-symphony/commit/cf7d19f47ab6d7a8caf830ca8956a443e91e87ff) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Harden WORKFLOW.md execution for [#437](https://github.com/hojinzs/github-symphony/issues/437): repo hooks now require explicit trust approval, hook environments are allowlisted to strip secrets, and Codex agent commands launch as argv without `bash -lc`.

## 0.5.0

### Minor Changes

- [#435](https://github.com/hojinzs/github-symphony/pull/435) [`4499b07`](https://github.com/hojinzs/github-symphony/commit/4499b076f4fe3f828b12b8f76bcc8867bacc779f) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Fix [#434](https://github.com/hojinzs/github-symphony/issues/434) by scoping GitHub Project V2 dispatch to the daemon repository by default. GitHub tracker projects now use `project.repository` unless `tracker.settings.repository` overrides it with `owner/name`; set `tracker.settings.repository: "*"` to opt out and dispatch across all linked repositories.

## 0.4.11

### Patch Changes

- [#431](https://github.com/hojinzs/github-symphony/pull/431) [`1a6bef4`](https://github.com/hojinzs/github-symphony/commit/1a6bef4c2f5194b11a7bc6d6e04cf405d42482f5) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Reduce GitHub GraphQL rate-limit dispatch dead zones by allowing positive
  remaining budget to continue polling while scaling the orchestrator poll
  interval continuously as token headroom drops. Documents token separation for
  co-hosted repository orchestrators. Refs [#427](https://github.com/hojinzs/github-symphony/issues/427).

## 0.4.10

### Patch Changes

- [#426](https://github.com/hojinzs/github-symphony/pull/426) [`d524bda`](https://github.com/hojinzs/github-symphony/commit/d524bdaefc6ac2acf8f6b8d78739f405a14be070) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Hide stale incomplete-turn recovery from repo status and repo explain after issue workspace cleanup removes the backing workspace for [#421](https://github.com/hojinzs/github-symphony/issues/421).

## 0.4.9

### Patch Changes

- [#419](https://github.com/hojinzs/github-symphony/pull/419) [`6f42e48`](https://github.com/hojinzs/github-symphony/commit/6f42e484c1c41a42c68a000a0c8c0c1ca3d9b33f) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Improve repository CLI error/help UX for [#399](https://github.com/hojinzs/github-symphony/issues/399): missing `WORKFLOW.md` now points to `workflow init`, repo error paths honor `--json`, repo run/explain help shows the `<issue>` format, unknown repo/workflow subcommands are clearer, and removed repo commands are hidden from help.

- [#420](https://github.com/hojinzs/github-symphony/pull/420) [`022c158`](https://github.com/hojinzs/github-symphony/commit/022c158a357a32a401a835c69dde512534b0a06e) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Add runtime selection to `gh-symphony setup` so issue [#390](https://github.com/hojinzs/github-symphony/issues/390) users can choose Codex or Claude Code during onboarding, pass `--runtime` in non-interactive setup, and receive a clear install hint when the selected runtime command is missing from `PATH`.

## 0.4.8

### Patch Changes

- [#417](https://github.com/hojinzs/github-symphony/pull/417) [`2e23d6d`](https://github.com/hojinzs/github-symphony/commit/2e23d6d224a9b293ede3c1d8bc50ab97f3bdcd25) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Use the shared English GitHub auth remediation in interactive `gh-symphony setup` failures, covering missing `gh`, unauthenticated, missing-scope, and token validation errors. Fixes [#397](https://github.com/hojinzs/github-symphony/issues/397).

- [#416](https://github.com/hojinzs/github-symphony/pull/416) [`6b1b389`](https://github.com/hojinzs/github-symphony/commit/6b1b389291c6d8dd93e9cd73e5440c9036ed9e0d) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Fix issue [#396](https://github.com/hojinzs/github-symphony/issues/396) so `-v` / `--verbose` surfaces stack traces and error cause chains for top-level CLI and orchestrator failures, including daemon startup diagnostics.

## 0.4.7

### Patch Changes

- [#411](https://github.com/hojinzs/github-symphony/pull/411) [`c7c8e2d`](https://github.com/hojinzs/github-symphony/commit/c7c8e2da90765b512851127c4f96921134ce4760) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Fix issue [#389](https://github.com/hojinzs/github-symphony/issues/389) so `gh-symphony repo` subcommands honor the documented global `--config` / `GH_SYMPHONY_CONFIG_DIR` runtime override instead of silently falling back to the cwd repo runtime.

- [#405](https://github.com/hojinzs/github-symphony/pull/405) [`0c1b0b8`](https://github.com/hojinzs/github-symphony/commit/0c1b0b8ec53e250e5485417b4d22f0733544140e) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Propagate configured GitHub Enterprise GraphQL endpoints into worker environments, validate `doctor` against the resolved GHES host, and surface endpoint diagnostics for [#388](https://github.com/hojinzs/github-symphony/issues/388).

- [#407](https://github.com/hojinzs/github-symphony/pull/407) [`b4dda49`](https://github.com/hojinzs/github-symphony/commit/b4dda49ff556f7ec745107525baa4714c1614801) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Fix `gh-symphony repo logs --level` to derive levels from structured event types, include turn failures in error results, validate unsupported level values, and report empty filtered results clearly for issue [#386](https://github.com/hojinzs/github-symphony/issues/386).

## 0.4.6

### Patch Changes

- [#404](https://github.com/hojinzs/github-symphony/pull/404) [`2c856dc`](https://github.com/hojinzs/github-symphony/commit/2c856dc64c324fe09ce97035e57156453702f557) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Fix `gh-symphony repo logs` to show structured event reasons and print scanned run events in chronological order across runs.

## 0.4.5

### Patch Changes

- [#380](https://github.com/hojinzs/github-symphony/pull/380) [`71180cf`](https://github.com/hojinzs/github-symphony/commit/71180cf7980ba9f5567821c7f00112f202bf1167) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Stop forcing Codex app-server workers for [#378](https://github.com/hojinzs/github-symphony/issues/378) into a staged `.codex-agent` home by default, so local runs consistently use the caller's normal Codex home unless `CODEX_HOME` is explicitly provided.

## 0.4.4

### Patch Changes

- [#379](https://github.com/hojinzs/github-symphony/pull/379) [`aa1cc8c`](https://github.com/hojinzs/github-symphony/commit/aa1cc8c43ce8652d789360fca9a9fc2f6adb9843) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Add `gh-symphony workflow init --tracker linear --linear-project-slug <slug>` so Linear-backed repositories can generate `WORKFLOW.md` without GitHub Project selection or GitHub tracker auth.

## 0.4.3

### Patch Changes

- [#376](https://github.com/hojinzs/github-symphony/pull/376) [`3d7e87b`](https://github.com/hojinzs/github-symphony/commit/3d7e87bc1e43d58d8eab3894343cab4024f5b578) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Fix `gh-symphony doctor` so Linear tracker runtime configs validate Linear project access instead of resolving the Linear project slug as a GitHub Project node ID.

## 0.4.2

### Patch Changes

- [#372](https://github.com/hojinzs/github-symphony/pull/372) [`248e1cc`](https://github.com/hojinzs/github-symphony/commit/248e1cc97020f1f1b620d453e5f1ccf15fa908ea) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Fix [#363](https://github.com/hojinzs/github-symphony/issues/363) by parsing YAML inline comments out of WORKFLOW frontmatter scalar values before repo init persists GitHub Project bindings.

## 0.4.1

### Patch Changes

- [#368](https://github.com/hojinzs/github-symphony/pull/368) [`b6d7600`](https://github.com/hojinzs/github-symphony/commit/b6d7600ec84b34f005b4626912448a36d5219b0c) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Stop generating repo-local `.gh-symphony/` ecosystem files for [#360](https://github.com/hojinzs/github-symphony/issues/360), keep
  `--skip-context` as a deprecated no-op, and offer interactive cleanup for legacy
  context/reference files.

## Unreleased

- The `.gh-symphony/` directory is no longer generated. Existing files are safe
  to delete; the legacy-directory prompt during `setup` / `workflow init` will
  offer to clean up for you.

## 0.4.0

### Minor Changes

- [#364](https://github.com/hojinzs/github-symphony/pull/364) [`3a88c2e`](https://github.com/hojinzs/github-symphony/commit/3a88c2e562871bb19ac4b5f3f5f6d18bbc5a6d9f) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Add composable `/gh-symphony` workflow reference files for schema and prompt-body postures, and generate multi-file skill directories for issue [#359](https://github.com/hojinzs/github-symphony/issues/359).

### Patch Changes

- [#367](https://github.com/hojinzs/github-symphony/pull/367) [`5b67c78`](https://github.com/hojinzs/github-symphony/commit/5b67c780151f34eee0869d4d008b69158f36c701) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Recover incomplete Codex turns that leave dirty issue workspaces by surfacing recovery diagnostics and redispatching with explicit dirty-workspace recovery context for [#365](https://github.com/hojinzs/github-symphony/issues/365).

## 0.3.0

### Minor Changes

- [#358](https://github.com/hojinzs/github-symphony/pull/358) [`1e828e1`](https://github.com/hojinzs/github-symphony/commit/1e828e1b4ef61a32798c5386127fdd5ea42b7645) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Make `blocker_check_states` an explicit setup/workflow init choice for [#357](https://github.com/hojinzs/github-symphony/issues/357), always serialize empty blocker selections, add independent `planning_states` for worker phase classification, and default missing blocker config to disabled instead of implicit `Todo`.

## 0.2.5

### Patch Changes

- [#353](https://github.com/hojinzs/github-symphony/pull/353) [`b983699`](https://github.com/hojinzs/github-symphony/commit/b983699c997295e62e61e847db2b6f23a137ba8b) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Fail fast during `gh-symphony repo start` when GitHub tracker authentication is missing, invalid, or lacks required scopes, with guided `gh auth` remediation for issue [#350](https://github.com/hojinzs/github-symphony/issues/350). Linear tracker starts now also require `LINEAR_API_KEY` to be present before orchestration begins.

## 0.2.4

### Patch Changes

- [#354](https://github.com/hojinzs/github-symphony/pull/354) [`40bb6ea`](https://github.com/hojinzs/github-symphony/commit/40bb6ea3033e2bd182c2ea8b74a866ea81906e18) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Add Linear tracker support for the runtime `--assigned-only` filter so issue polling can be scoped to Linear issues assigned to the API key identity. References [#349](https://github.com/hojinzs/github-symphony/issues/349).

## 0.2.3

### Patch Changes

- [#351](https://github.com/hojinzs/github-symphony/pull/351) [`87a42e6`](https://github.com/hojinzs/github-symphony/commit/87a42e6b6808fff8a88b8c9c9f3147f0ba9de750) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Move the GitHub assignee filter to `gh-symphony repo start --assigned-only`, stop persisting new setup/repo init state for it, and keep legacy `tracker.settings.assignedOnly` configs working with a deprecation warning for [#348](https://github.com/hojinzs/github-symphony/issues/348).

## 0.2.2

### Patch Changes

- [#346](https://github.com/hojinzs/github-symphony/pull/346) [`f6f6b40`](https://github.com/hojinzs/github-symphony/commit/f6f6b40a3a8d69c5be31b9d5f174ff6dee01a8b1) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Add explicit dispatch priority mappings for GitHub Project V2 workflows from issue [#236](https://github.com/hojinzs/github-symphony/issues/236), including `tracker.priority` configuration, generated setup/init mappings, drift diagnostics, and no-fallback runtime behavior while preserving legacy `tracker.priority_field` compatibility.

## 0.2.1

### Patch Changes

- [#344](https://github.com/hojinzs/github-symphony/pull/344) [`3d4fecc`](https://github.com/hojinzs/github-symphony/commit/3d4fecc8b446b44dc386e3584839c7ac6767e086) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Fix worker convergence detection so clean workspaces after successful commits are treated as productive when Git HEAD advances, preventing false `convergence_detected: workspace unchanged` failures for issue [#343](https://github.com/hojinzs/github-symphony/issues/343).

## 0.2.0

### Minor Changes

- [#333](https://github.com/hojinzs/github-symphony/pull/333) [`364e090`](https://github.com/hojinzs/github-symphony/commit/364e09051762bcb5a5da0ba0ac6d222a76d82c54) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Add Linear tracker support for issue [#312](https://github.com/hojinzs/github-symphony/issues/312), including WORKFLOW.md validation for `tracker.kind: linear` and `tracker.project_slug`, orchestrator polling through the Linear adapter, and runtime-managed `linear_graphql` worker access.

## 0.1.4

### Patch Changes

- [#330](https://github.com/hojinzs/github-symphony/pull/330) [`330a625`](https://github.com/hojinzs/github-symphony/commit/330a625c6fa7902379c4c3af1de3f9c1cd665e28) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Fix claude-print worker turns for issue [#329](https://github.com/hojinzs/github-symphony/issues/329) by sending Claude Code 2.1.x-compatible stream-json user messages and surfacing Claude stderr in runtime failure reports.

## 0.1.3

### Patch Changes

- [#326](https://github.com/hojinzs/github-symphony/pull/326) [`66686f4`](https://github.com/hojinzs/github-symphony/commit/66686f4a3b3a2034c551d9218cedaebf5d871f7e) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Keep Symphony-managed Claude MCP config in the issue runtime directory so retries do not fail on a generated workspace `.mcp.json` dirty status. Fixes [#325](https://github.com/hojinzs/github-symphony/issues/325).

## 0.1.2

### Patch Changes

- [#304](https://github.com/hojinzs/github-symphony/pull/304) [`826c6ae`](https://github.com/hojinzs/github-symphony/commit/826c6ae1e9e5e379f9c620595a9e837af2021aaa) Thanks [@hojinzs](https://github.com/hojinzs)! - Expose normalized linked pull request prompt variables, including top-level `issue.linked_pull_requests` entries with missing optional PR fields represented as `null`.

## 0.1.1

### Patch Changes

- [#319](https://github.com/hojinzs/github-symphony/pull/319) [`d82f0da`](https://github.com/hojinzs/github-symphony/commit/d82f0da65dcac3ec136c9f7c4d8c726489415673) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Allow `gh-symphony init` Claude runtime preflight to pass with Claude Code local authentication instead of requiring `ANTHROPIC_API_KEY`.

## 0.1.0

### Minor Changes

- [#306](https://github.com/hojinzs/github-symphony/pull/306) [`d5fbb53`](https://github.com/hojinzs/github-symphony/commit/d5fbb5350ce5ea89484cf46dbf0699e48859984b) Thanks [@moncher-dev](https://github.com/moncher-dev)! - @gh-symphony/cli: BREAKING — restructure CLI to repo-centric model
  - Removed: top-level `start`, `stop`, `status`, `run`, `recover`, `logs`, `init`
  - Removed: `project` namespace (add/list/remove/switch/start/stop/status/explain)
  - Removed: `repo add`, `repo remove`, `repo sync`, `repo list`
  - Added: `repo run`, `repo recover`, `repo logs`, `repo explain`
  - The orchestrator now binds strictly to the cwd repository via `repo init`.
    Per-repo runtime: `<repo>/.runtime/orchestrator/`.
  - Migrate by running `gh-symphony repo init` in each target repository.

## 0.0.22

### Patch Changes

- [#269](https://github.com/hojinzs/github-symphony/pull/269) [`adbdd07`](https://github.com/hojinzs/github-symphony/commit/adbdd07acf5da01494789036ef125af361392700) Thanks [@moncher-dev](https://github.com/moncher-dev)! - BREAKING: switch repository orchestration commands to the cwd-based single-repo workflow. `gh-symphony repo init/start/status/stop` now use repo-local `.runtime/orchestrator` state, `--project-id` is rejected with a removal error, and `repo init` migrates a single legacy `.runtime/orchestrator/projects/<projectId>` directory while failing with manual cleanup guidance for multiple legacy project directories.

- [#274](https://github.com/hojinzs/github-symphony/pull/274) [`6ebe9d5`](https://github.com/hojinzs/github-symphony/commit/6ebe9d550601bd0a2cc6a07f83a05e2a816b2b49) Thanks [@moncher-dev](https://github.com/moncher-dev)! - BREAKING: complete the single-repository orchestrator transition. Runtime
  state is now repo-local, project routing is no longer part of the public status
  surface, project configs use one canonical `repository`, and Docker E2E now
  validates the `git clone -> cd -> repo init -> repo start` golden path.

## Unreleased

### Minor Changes

- BREAKING: switch repository orchestration commands to the cwd-based single-repo workflow. `gh-symphony repo init/start/status/stop` now use repo-local `.runtime/orchestrator` state, `--project-id` is rejected with a removal error, and `repo init` migrates a single legacy `.runtime/orchestrator/projects/<projectId>` directory while failing with manual cleanup guidance for multiple legacy project directories.

## 0.0.21

### Patch Changes

- [#259](https://github.com/hojinzs/github-symphony/pull/259) [`9caeded`](https://github.com/hojinzs/github-symphony/commit/9caededa6e979eee71efc64a565f36953c55556b) Thanks [@hojinzs](https://github.com/hojinzs)! - Add Claude as a first-class agent runtime alongside Codex. The CLI now lets you pick a runtime during `init`, runs Claude preflight checks (auth, broker probe), and ships a `claude -p` spawn-loop adapter with session-id persistence, stream-json event mapping, prompt constraints, and a composed GitHub GraphQL MCP config. Worker agent events are normalized to runtime-neutral names and the workflow `runtime` block is parsed in core.

## 0.0.20

### Patch Changes

- [#196](https://github.com/hojinzs/github-symphony/pull/196) [`9a5dcca`](https://github.com/hojinzs/github-symphony/commit/9a5dcca7dc5549091b3f4e2c9f99a828f6d1b5a4) Thanks [@moncher-dev](https://github.com/moncher-dev)! - Align worker session restarts with the Symphony spec so active issues are not suppressed after legacy issue-level budget totals are exceeded.

## 0.0.19

### Patch Changes

- [`c1e26ab`](https://github.com/hojinzs/github-symphony/commit/c1e26ab6aee442a33e57130f272372eca0ef4f87) Thanks [@hojinzs](https://github.com/hojinzs)! - Add upgrade, setup, repo sync, start --once, and doctor --fix commands with various bug fixes for token auth, assigned-only flags, and orchestrator redispatch

  ### New Commands
  - `upgrade`: self-upgrade CLI
  - `setup`: one-command setup flow
  - `repo sync`: sync repository configurations
  - `start --once`: single-run mode
  - `doctor --fix`: auto-remediation mode
  - `init --dry-run`: preview mode before initialization
  - workflow authoring commands

  ### Bug Fixes
  - Fix token fallback validation and env token priority in interactive auth
  - Fix assigned-only flag preservation in interactive setup
  - Fix repo sync prune order
  - Fix orchestrator redispatch for re-entered active issues
  - Fix doctor to fail fast when git probe breaks

## 0.0.18

### Patch Changes

- [`8bb3618`](https://github.com/hojinzs/github-symphony/commit/8bb361859bbf02e8aa470b4c56188943544ce85a) Thanks [@hojinzs](https://github.com/hojinzs)! - Fix GitHub tracker polling rate-limit backoff and harden orchestrator retry suppression per issue

## 0.0.17

### Patch Changes

- fix(cli): inject version at build time and bundle worker entrypoint

## 0.0.16

### Patch Changes

- fix(release): bundle worker entrypoint for standalone CLI deployment

## 0.0.15

### Patch Changes

- refactor(release): bundle internal packages and publish only cli
  - Switch to tsup bundling with all @gh-symphony/\* packages inlined
  - Mark internal packages as private (no longer published to npm)
  - Add git tag and GitHub Release creation on publish
  - Configure OIDC trusted publisher environment

## 0.0.11

### Patch Changes

- Updated dependencies []:
  - @gh-symphony/core@0.0.11
  - @gh-symphony/orchestrator@0.0.11
  - @gh-symphony/tracker-github@0.0.11
  - @gh-symphony/worker@0.0.11

## 0.0.10

### Patch Changes

- fix(core): remove duplicate "workspaces" segment in issue workspace path resolution — fixes ENOENT when provisioning issue workspaces

- Updated dependencies []:
  - @gh-symphony/core@0.0.10
  - @gh-symphony/orchestrator@0.0.10
  - @gh-symphony/tracker-github@0.0.10
  - @gh-symphony/worker@0.0.10

## 0.0.9

### Patch Changes

- Interactive project selection, project add advanced options, CLI prompt alignment, and cancel exit code preservation

- Updated dependencies []:
  - @gh-symphony/core@0.0.9
  - @gh-symphony/orchestrator@0.0.9
  - @gh-symphony/tracker-github@0.0.9
  - @gh-symphony/worker@0.0.9

## 0.0.8

### Patch Changes

- Issue-centric state model refactor, commander CLI migration, issue status endpoint, blocker normalization, and continuation retry fixes

- Updated dependencies []:
  - @gh-symphony/core@0.0.8
  - @gh-symphony/orchestrator@0.0.8
  - @gh-symphony/tracker-github@0.0.8
  - @gh-symphony/worker@0.0.8

## 0.0.7

### Patch Changes

- feat: add project management skills and restructure initialization; remove control-plane app; harden project list status

- Updated dependencies []:
  - @gh-symphony/core@0.0.7
  - @gh-symphony/orchestrator@0.0.7
  - @gh-symphony/tracker-github@0.0.7
  - @gh-symphony/worker@0.0.7

## 0.0.6

### Patch Changes

- [`3d2cfd7`](https://github.com/hojinzs/github-symphony/commit/3d2cfd781b6581b3071d1ccf26f8c0c7dca37701) Thanks [@hojinzs](https://github.com/hojinzs)! - Fix assigned-only filter, status watch refresh, and dashboard display issues.
  - feat: add `assignedOnly` tracker filter to limit issues to the authenticated user ([#4](https://github.com/hojinzs/github-symphony/issues/4))
  - fix: correct `gh auth status` stdout parsing for assigned-only prompt ([#4](https://github.com/hojinzs/github-symphony/issues/4))
  - fix: validate string settings in tracker-github config ([#5](https://github.com/hojinzs/github-symphony/issues/5))
  - fix: refresh status watch snapshots promptly on tick ([#5](https://github.com/hojinzs/github-symphony/issues/5))
  - fix: fix ID truncation, missing STAGE column, and token tracking in dashboard ([#5](https://github.com/hojinzs/github-symphony/issues/5))

- Fix idempotent workspace bootstrap and simplify tenant configuration.
  - fix(worker): make `after_create` repository bootstrap idempotent — reuse existing checkout via `git pull --ff-only` instead of re-cloning; fail explicitly when the directory exists but is not a git repository ([#9](https://github.com/hojinzs/github-symphony/issues/9))
  - fix(control-plane): update default hook generation to match idempotent bootstrap behaviour ([#9](https://github.com/hojinzs/github-symphony/issues/9))
  - refactor(cli): simplify `project add` by removing status-mapping lookup, runtime selection, and per-project `WORKFLOW.md` / `workflow-mapping.json` generation ([#7](https://github.com/hojinzs/github-symphony/issues/7))
  - refactor(core): remove `runtime` block from `OrchestratorProjectConfig`; orchestrator now resolves runtime exclusively from per-repository `WORKFLOW.md` ([#7](https://github.com/hojinzs/github-symphony/issues/7))

- Updated dependencies [[`3d2cfd7`](https://github.com/hojinzs/github-symphony/commit/3d2cfd781b6581b3071d1ccf26f8c0c7dca37701)]:
  - @gh-symphony/core@0.0.6
  - @gh-symphony/orchestrator@0.0.6
  - @gh-symphony/tracker-github@0.0.6
  - @gh-symphony/worker@0.0.6

## 0.0.2

### Patch Changes

- Large-scale changes

- Updated dependencies []:
  - @gh-symphony/core@0.0.2
  - @gh-symphony/orchestrator@0.0.2
  - @gh-symphony/tracker-github@0.0.2
  - @gh-symphony/worker@0.0.2
