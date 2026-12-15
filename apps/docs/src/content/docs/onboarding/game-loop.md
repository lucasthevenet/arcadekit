---
title: How a game runs
description: Follow a jump through input, a fixed simulation tick and a Canvas view.
---

Imagine pressing Space just before the first gem. Three things have to happen. The game reads the button, works out where the runner goes and draws the result.

## Read the input

A **scene** describes the rules of a game. Gem Run asks for a single button called `jump`. The browser can connect Space, a click or a tap to that button. The scene receives the same value for all three.

## Advance one tick

The scene keeps the runner’s position, speed and collected gems in its **model**. Every simulation step, or **tick**, takes the previous state and an input sample and produces a new state.

Here are two possible starts to the same run. You'll define `Run` in the next lesson.

```ts
const start = Run.initial({})
const walk = Run.step(start, { input: { jump: false } })
const leap = Run.step(start, { input: { jump: true } })
```

| State | Distance from the left | Height above ground |
| --- | ---: | ---: |
| `start.model` | 16 px | 0 px |
| `walk.state.model` | 18 px | 0 px |
| `leap.state.model` | 18 px | 4 px |

Both calls start from the same position. The first call leaves `start` intact, so the second can try a different input. That’s also how a test can compare two jumps without opening a browser.

## Draw the result

In the browser, `BrowserHost` reads input and advances the scene at its chosen rate. Gem Run uses `Tick.fixed(60)`, so 60 ticks represent one second. The display can refresh at a different rate.

The **view** reads the model and draws the runner and the remaining gems. Moving from a square to an animated sprite only changes the view. The jump still reaches the same height on the same tick.

In [Build Gem Run](/start/), you'll use Effect to run the browser host and stop it when Vite reloads your code.
