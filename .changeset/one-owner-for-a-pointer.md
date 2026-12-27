---
"arcadekit": minor
---

A pointer belongs to what it goes down on, until it lifts. A click on a button of the page no longer presses an action of `Input.pointerDown()` as well:

```ts
const PadKeys = Input.bind(Pad, { Boost: [Input.key("Space"), Input.pointerDown()] })
h.button.on("click", Pad.Boost).children("Boost") // One click is one press, where it was two
```

`Input.pointerDown()` and `Input.wheel()` now hear what `Browser.surface` draws, and HTML keeps its own clicks and wheel turns. Before, they heard the whole mounted element.

- **A page without a surface**: replace `Input.pointerDown()` with `.on("click", Pad.Boost)` in a view. The console says so the first time a click does nothing there.
- **HTML over a surface** takes the pointer, also where it is transparent. Give a HUD that covers the game `pointer-events: none`, and its buttons `pointer-events: auto`.
- **A `<canvas>` of your own** in an HTML view belongs to the page, like any other element.
- **A drag** stays with what it began on. A press that begins on a button or beside the game does not reach the game.
- **An element around a surface** with `.on("click", …)` does not hear clicks on the surface while an action listens to `Input.pointerDown()`.

The [input guide](https://arcadekit.dev/guides/input/#which-clicks-the-game-hears) has the whole rule. Recordings, saved bindings and the network format stay the same.
