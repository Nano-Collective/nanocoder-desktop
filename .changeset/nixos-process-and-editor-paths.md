---
"@nanocollective/nanocoder-desktop": patch
---

Support NixOS and non-FHS Linux installations when locating `ps` and desktop editors (`code`, `cursor`, `zed`). `systemPs` now checks `/bin/ps`, `/usr/bin/ps`, `/run/current-system/sw/bin/ps`, and absolute `PATH` entries while keeping project-root exclusion intact, and Linux editor lookup includes Nix profile directories (`/run/current-system/sw/bin`, `/nix/var/nix/profiles/default/bin`, `/etc/profiles/per-user/<user>/bin`, `~/.nix-profile/bin`).
