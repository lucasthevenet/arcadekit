---
title: Change the course
description: Move the gems in Gem Run and test how the new layout changes the jump timing.
---

Start with the project from [Build Gem Run](/start/). The runner collects all three gems by jumping on tick 48. What happens if every gem moves 20 pixels to the right?

## Move the gems

Replace the `gems` array in `src/game.ts`. Keep the heights, speed and gravity the same.

```ts
export const gems = [
  { x: 148, height: 28 },
  { x: 180, height: 48 },
  { x: 212, height: 28 }
]
```

Run `pnpm exec vitest run`. The first assertion now gets an empty array because the jump on tick 38 misses every gem. To work out the new timing, look at how far the runner travels in one tick.

## Predict the winning jump

The runner covers 120 pixels per second at 60 ticks per second. That’s two pixels per tick. To take off 20 pixels farther down the course, wait **10 more ticks**.

Replace the contents of `src/game.test.ts` with this comparison.

```ts
import { expect, it } from "vitest"
import { simulate } from "./game"

it("reaches the shifted gems by jumping ten ticks later", () => {
  const original = simulate(48)
  const delayed = simulate(58)

  expect(original.at(-1)!.model.collected).toEqual([180])
  expect(delayed.at(-1)!.model.collected).toEqual([148, 180, 212])
})
```

Run the test again, then play with `pnpm dev`. The Canvas view already reads the gems from the scene file, so the new course appears without any edits to `src/main.ts`.

## Keep building

Try [adding a score display](/guides/ui/), [animating the runner](/guides/animation/) or [recording a run](/guides/replay/). You can also [browse all guides](/guides/) or look up [`Scene.step` in the reference](/api/core/scene/).
