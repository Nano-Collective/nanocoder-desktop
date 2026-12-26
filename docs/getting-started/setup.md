---
title: Setup
description: Configure a provider in Nanocoder and open your first project
sidebar_order: 3
---

# Setup

## Provider and model

Nanocoder owns its models and provider keys. Configure them in Nanocoder's own configuration, as you would for the command line tool. The desktop reads the model and mode choices Nanocoder offers and does not keep provider keys of its own.

## Open a project

Choose a project folder in the system picker. Picking a folder does not grant trust. Check the full path and the settings Nanocoder reports. **View details** explains what can run. Choose **Trust and open** only if you trust the source. **Cancel** leaves the folder closed. You can review it again or choose another folder.

Nanocoder remembers the folder and its trust settings. When Nanocoder reports changed settings or needs approval after an upgrade, review the folder again. Normal source edits do not reset trust. Tool permissions still apply. Each project keeps its own chats, and you can close the app and continue the same chat later.

## A Nanocoder inside the project

The desktop never runs a Nanocoder or Node.js that lives inside the project you open, because a project must not supply its own agent. If it finds one, it says so, names the path it found, and does not offer to retry, since starting again cannot change the answer.

This happens most often when you work on Nanocoder itself: a global `nanocoder` made with `npm link` points back into your Nanocoder checkout, so opening that checkout as a project finds the agent inside it. To work on it, run the desktop against a Nanocoder outside the checkout, for example a released version installed globally, or a second clone or worktree in another folder that you have built:

```bash
NANOCODER_DESKTOP_CLI=/absolute/path/to/other-clone/dist/cli.js
```

`NANOCODER_DESKTOP_NODE` does the same for Node.js. Then open the project again.
