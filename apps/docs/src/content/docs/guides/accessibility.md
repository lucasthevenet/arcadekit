---
title: "Accessibility and localization"
topics: [accessibility]
---

```ts
import { Effect } from "effect"
import { Accessibility, Locale } from "arcadekit/accessibility"

const messages = Locale.define("en", { score: "{n} points" }, { es: { score: "{n} puntos" } })
const hud = (root: HTMLElement) => Effect.gen(function*() {
  const text = messages("es-MX")
  const ui = yield* Accessibility.mount(root, { locale: text.locale })
  ui.announce(text.text("score", { n: 12 }))
  yield* Effect.never
})
```

Run it in a scope. Mount on a dedicated root to own its language, direction, `--text-scale`, safe-area variables, data attributes and a polite live region. Apply text scaling and motion or contrast rules in CSS. `ui.read()` reflects media queries until overridden by `ui.update`. Announce meaningful changes. Remap gameplay keys with [`Input.bindings`](/guides/input/#rebind-controls).

For a menu in HTML use [`UI.cursor`](/guides/ui/#build-a-menu). Arrows, a gamepad, a mouse, Tab and a screen reader then share one place, which has the focus of the browser. [Controls](/guides/controls/#let-a-player-use-them) that are drawn on a canvas do that by themselves. The rows of a cursor go from the left to the right on the screen, so turn them round for a language that reads from the right:

```ts
const bells = yield* UI.cursor(Effect.map(locale.get, now => [Locale.direction(now) === "rtl" ? ["high", "low"] : ["low", "high"]]))
```

`Locale.define` checks placeholder names. Text, number and plural helpers use the chosen catalog locale. `Captions.track(cues).at(time)` returns overlapping cues with inclusive starts and exclusive ends. Use the same units for both. Call `Haptics.pulse` from an input gesture with explicit opt-in. Unavailable hardware returns false. Run `pnpm run test:accessibility` for keyboard, simulated controller and RTL checks and `pnpm run bench:accessibility` for formatting.
