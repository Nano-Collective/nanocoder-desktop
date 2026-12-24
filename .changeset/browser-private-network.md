---
"@nanocollective/nanocoder-desktop": patch
---

"Allow public sites" no longer opens addresses on a private network. Private, link-local and metadata addresses and `.local`, `.internal` and `localhost` names are refused with the setting on or off, with a notice that says so, and the agent is told the same instead of being asked.
