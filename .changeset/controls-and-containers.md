---
"arcadekit": minor
---

`arcadekit/ui` has controls: nodes of a page that are laid out and draw themselves with any 2D renderer. `UI.Label`, `UI.ProgressBar` and `UI.TextureRect` show something, `UI.column`, `UI.row`, `UI.grid` and `UI.stack` arrange what is below a node, `UI.Column` and the others do so for a part of a node, and `UI.control` makes a node of your own a control. `UI.Theme` says how they look.

`story.ui(view)` finds a control of a page by its role and name and says where it is, without a browser.
