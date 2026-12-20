---
"@nanocollective/nanocoder-desktop": minor
---

Add standalone threads that are not tied to a project folder. They run in an empty folder the app keeps in its data folder, have no project files, Git, checkpoints, terminal or desktop browser, and start in the default mode from Preferences. Nanocoder's own browser tool follows its setting. That folder is trusted without asking while it is empty and Nanocoder 1.32.0 or later has never trusted it; folders you pick still ask.
