---
"@nanocollective/nanocoder-desktop": patch
---

When Nanocoder cannot be found, the welcome page, the project rail, the projects dialog and the command palette offer one setup step instead of a dead end. A development build says `set up Nanocoder` and explains how to install it or point the app at a copy; a packaged build says `repair bundled runtime`. Declining Nanocoder's trust prompt now shows the folder as not trusted, with `review trust again` and `choose another folder`, instead of a failure alert.
