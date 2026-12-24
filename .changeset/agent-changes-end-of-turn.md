---
"@nanocollective/nanocoder-desktop": patch
---

Keep manual edits made after an agent turn finishes out of "agent changes" in Review. The desktop now keeps a bounded in-memory end-of-turn copy of each touched file so "agent changes" compares Nanocoder's pre-edit snapshot with the end-of-turn copy. When the file changes on disk afterwards, Review notes that and offers "since the turn snapshot" for the live comparison.
