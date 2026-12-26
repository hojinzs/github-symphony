---
"@gh-symphony/cli": patch
---

Select the configured runtime profile and model from the current issue state on dispatch and retry. Workers keep that profile for the run and report a startup error if it disappears before launch (#1103).

Stop project daemons before installing this upgrade and start them again afterward. Older daemons omit the profile ID required by new workers, even for workflows without profiles. Each retry now emits a `run-dispatched` event.
