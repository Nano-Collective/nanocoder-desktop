---
"@nanocollective/nanocoder-desktop": patch
---

Support NixOS and non-FHS Linux installations when locating `ps` and desktop editors (`code`, `cursor`, `zed`). `systemPs` checks `/bin/ps`, `/usr/bin/ps`, and absolute Nix profile locations (`/run/current-system/sw/bin/ps`, `/nix/var/nix/profiles/default/bin/ps`, `/etc/profiles/per-user/<user>/bin/ps`, `~/.nix-profile/bin/ps`) without `PATH` lookup while keeping project-root exclusion intact, and Linux editor lookup includes the same Nix profile directories (plus `zeditor` for Zed).
