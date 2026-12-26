---
title: "Accessibility and localization"
topics: [accessibility]
---

```ts
import { Effect } from "effect"
import { Accessibility, Focus, Locale } from "arcadekit/accessibility"

const messages = Locale.define("en", { score: "{n} points" }, { es: { score: "{n} puntos" } })
const menu = (root: HTMLElement) => Effect.gen(function*() {
  const text = messages("es-MX")
  const ui = yield* Accessibility.mount(root, { locale: text.locale })
  const buttons = yield* Focus.group(root, { columns: 2 })
  buttons.move("first")
  ui.announce(text.text("score", { n: 12 }))
  yield* Effect.never
})
```

Run the menu in a scope. Mount on a dedicated root to own its language, direction, `--text-scale`, safe-area variables, data attributes and a polite live region. Apply text scaling and motion or contrast rules in CSS. `ui.read()` reflects media queries until overridden by `ui.update`. Announce meaningful changes. Native buttons retain Tab and Enter behavior. Feed the active menu one gamepad sample per frame with `buttons.gamepad(pad)`. [Controls](/guides/controls/#let-a-player-use-them) that are drawn on a canvas do all of that by themselves. Remap gameplay keys with [`Input.Bindings`](/guides/input/#rebind-controls).

`Locale.define` checks placeholder names. Text, number and plural helpers use the chosen catalog locale. `Captions.track(cues).at(time)` returns overlapping cues with inclusive starts and exclusive ends. Use the same units for both. Call `Haptics.pulse` from an input gesture with explicit opt-in. Unavailable hardware returns false. Run `pnpm run test:accessibility` for keyboard, simulated controller and RTL checks and `pnpm run bench:accessibility` for formatting.
