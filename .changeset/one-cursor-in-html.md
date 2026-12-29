---
"arcadekit": minor
---

`UI.cursor` is the cursor of a menu in HTML. Keys, a gamepad, a mouse, a finger, Tab and a screen reader all use the same one:

```ts
const menu = yield* UI.cursor(["play", "options"])
yield* Node.connect(menu.chosen, ({ id }) => app.go(id))

h.button.attrs(h.item(menu, "play")).children("Play") // In the view
```

- `UI.Keys` move it, so give `UI.DefaultKeys` or a table of your own to `Input.layer`. The newest menu has these keys, and the game behind it does not.
- An item by itself is a row. `[["low", "mid", "high"], "back"]` is a row of three and a row of one. Left and Right go along a row of several, and tell `turned` on a row of one.
- `moved` tells where it went, for a sound or a preview. This is also told when an item goes away while the cursor is at it.
- The element at the cursor has `data-cursor` for its style, and the focus of the browser.
- The page logs a warning when the cursor stays at an item that the view forgot.

[Build a menu](https://arcadekit.dev/guides/ui/#build-a-menu) has an example, and says how to test one.

**Breaking:** `Focus` of `arcadekit/accessibility` is gone. Use `UI.cursor` in place of `Focus.group`. Rows take the place of `columns`, `go` and `choose` that of `move`, and the page reads the gamepad. `Home` and `End` do nothing now. In a language that reads from the right, [turn the rows round](https://arcadekit.dev/guides/accessibility/).
