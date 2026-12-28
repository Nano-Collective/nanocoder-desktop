---
"@nanocollective/nanocoder-desktop": patch
---

The in-app browser now blocks navigation to private and link-local IP addresses and local network names even when “Allow public sites” is on. Local development servers still work on `localhost`, `127.0.0.1` and `[::1]`.
