# Issue 110 visual checks

The Linux Instabox ran the built Electron app with fake Nanocoder and temporary projects. Each minimum-width capture is 640 × 800 CSS pixels.

| Surface | Coverage | Captures |
| --- | --- | --- |
| Renderer | 29 states from the UI capture manifest, plus the five non-Runtime settings tabs, Usage, thread details, the terminal drawer and three workbench tabs. | [40 light states](renderer/light-overview.png) · [40 dark states](renderer/dark-overview.png) · [individual screenshots](renderer/) |
| Native confirmation dialogs | Folder trust, delete chat history and YOLO consent. An isolated Electron harness called the production consent builders with fixture names and a 640px parent and displayed each real OS dialog. Each dialog was dismissed with Escape. | [both themes](native/overview.png) · [individual screenshots](native/) · [before the copy changes](native/before/) |
| Runtime version row | Crops from the original Linux Runtime comparison. | [before](before-runtime.png) · [after](after-runtime.png) |

At minimum width, the inspected renderer states showed no new spacing or alignment defect. The three native dialogs fit on screen in both GTK themes. Their explanatory text wrapped inside the dialog and both action buttons remained fully visible. Native verification was performed on Linux.
