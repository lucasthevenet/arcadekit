---
"arcadekit": minor
---

`arcadekit/ui` has controls: nodes of a page that are laid out and draw themselves with any 2D renderer. `UI.Label`, `UI.ProgressBar` and `UI.TextureRect` show something, `UI.Button` and `UI.Slider` are used, `UI.column`, `UI.row`, `UI.grid` and `UI.stack` arrange what is below a node, `UI.Column` and the others do so for a part of a node, and `UI.control` makes a node of your own a control. `UI.Theme` says how they look.

A player uses them with a mouse, a finger, a gamepad, the keys of `UI.Keys`, Tab or a screen reader. A press on a control and the keys that use it do not reach the game under it. While a node holds back `UI.Keys` or `"all"`, the focus stays in it and arrows move it to the next control. For each control that has a name the page has an element where it is drawn, so a screen reader finds a menu as a dialog with buttons.

`story.ui(view)` finds a control of a page by its role and name, says where it is and taps it, without a browser.
