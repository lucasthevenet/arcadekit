---
title: How a game runs
description: Follow a jump through input, a fixed simulation tick and a drawing.
---

Imagine pressing Space just before the first gem. Three things have to happen. The game reads the button, works out where the runner goes and draws the result.

## Read the input

A game is made of **nodes**, and a node describes the rules of one part of it. Gem Run is a single node, and it listens to a single button called `Jump`. Space, a click and a tap are all connected to that button. The node hears the same press for all three.

## Advance one tick

The node keeps the runner’s position, speed and collected gems in its **state**. Every step of the game, or **tick**, takes the previous state and an input sample and produces a new state.

Here are two possible starts to the same run. You'll write `Game` and its `Pad` in the next lesson. A **story** plays a game without a browser. `Story.simulate` opens one inside an Effect, so you write `yield*` before it.

```ts
const walk = yield* Story.simulate(Game)
walk.tick()

const leap = yield* Story.simulate(Game)
leap.hold(Player.Id.make("0"), Pad.Jump, true)
leap.tick()
```

| Runner | Distance from the left | Height above ground |
| --- | ---: | ---: |
| before the first tick | 16 px | 0 px |
| `walk.read(run => run.runner)` after one tick | 18 px | 0 px |
| `leap.read(run => run.runner)` after one tick | 18 px | 4 px |

Both stories start from the same position and differ only in their input. The same input always gives the same run. That’s how a test can compare two jumps without opening a browser.

## Draw the result

In the browser, `Browser.run` reads input and advances the game at a fixed rate. The default is 60 ticks per second. The display can refresh at a different rate.

Another node **follows** the game. It reads the state and draws the runner and the remaining gems. Drawing an animated sprite only changes that node. The jump still reaches the same height on the same tick.

In [Build Gem Run](/start/), you'll use Effect to run the browser host and stop it when Vite reloads your code.
