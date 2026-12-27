---
"arcadekit": minor
---

An element of the page can hold an action, for a brake or a wheel under a thumb:

```ts
h.button.attrs(h.hold(Drive.Brake)).children("Brake")
h.div.class("wheel").attrs(h.hold(Drive.Steer)) // 0 in the middle, 1 at the right edge
h.div.class("lever").attrs(h.hold(Drive.Lift, { along: "y" }))
yield* UI.Button.add("Brake", { label: "Brake", hold: Drive.Brake }) // On a canvas
```

It lasts from when a pointer goes down on the element until that pointer lifts, wherever it goes, and for several fingers at once. Space and Enter hold a button that has the focus. The game reads all of it like a key, so it is recorded, replayed and predicted as before. It ends early when the element is disabled or gone, when a menu captures everything, and when the window loses the focus.

`UI.control` takes `hold` as well: a button with `role: "button"`, and an axis with `role: "image"`. A sampler of `Input.sampler` has `hold(action, value)`, for a host of your own.

Use it in place of a `zone` that lies under a button, and of `pointerdown` and `pointerup` handlers that keep what is held in a node. `zone` still works. See [holding an action with an element](https://arcadekit.dev/guides/input/#hold-an-action-with-an-element).
