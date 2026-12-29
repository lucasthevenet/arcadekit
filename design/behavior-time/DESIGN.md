# Behavior trees: a tree has the time of its node

Status: **built.** This is I1 of [#973](https://github.com/lucasthevenet/arcadekit/issues/973), and [the guide](../../apps/docs/src/content/docs/guides/ai.md) teaches it. "Before" below is 414b9418.

## In short

1. The option `while` is now `turn`. It says in which ticks a tree thinks, and nothing about time.
2. `Behavior.wait`, the `elapsed` of an action and `mind.elapsed` read the clock of the node. None of them counts visits.
3. A pause is `Node.timeScale` (C3), the one way to stop time.
4. No other public name or signature changes.

A one second wait, by how often the tree has a turn. The numbers are the tick in which the next task runs.

| A turn on | Before | Now |
| --- | --- | --- |
| Every tick | 61 | 61 |
| 1 tick in 2 | 122 | 62 |
| 1 tick in 4 | 244 | 64 |
| 1 tick in 8 | 488 | 72 |

It is 72 and not 61 because the tree first thinks in tick 8. The second is over in tick 68, and the next turn is tick 72.

## The cause

The tree kept `elapsed` and added one tick to it on each visit. So a tick that `while` skipped did not count.

The docs and a test called this a pause: "in between it stands still". The issue used the same option to let a tree think less often. One boolean cannot mean both. A pause needed `while` until C3 was built, and now it has a better way.

## What Godot does

Read at Godot b729a56c, LimboAI fb3ff803 and Beehave fe589153.

- **Godot has no behavior tree.** A `Timer` counts the frames in which it processes. Disabling the node stops it, so a pause belongs to the node. A request for a slower `_process` ([proposal 156](https://github.com/godotengine/godot-proposals/issues/156)) was closed: use a `Timer`, or count frames.
- **Beehave has this bug.** `tick_rate` runs the tree every n frames, and its delay and time limit add one frame per visit. Its cooldown had the same fault. [PR 408](https://github.com/bitbrain/beehave/pull/408) fixed that one by keeping the moment at which it ends.
- **LimboAI avoids it.** A game that skips frames calls `update(delta)` with the whole gap. The player is a node of its own, so stopping that node stops the tree.

We take the moment from Beehave and the pause of a node from Godot. Beehave uses wall time, which ignores a pause and a time scale. We use the clock of the node, as `Tween`, `Timeline` and `Ability` do.

## The shape

```ts
// The cell of the tree. Null is the root. It was { active: string | null, elapsed }.
const Cursor = Schema.NullOr(Schema.Struct({ active: Schema.String, since: Ticks }))

// The last tick that the tree is done with. Before that, a tick does not count yet. playback.ts does the same.
let done: Beat | undefined
const reached = () => exact(time.now - (node.tree.beat && done !== node.tree.beat ? time.pace : 0))
// What wait, an action, mind.elapsed and the inspector all read.
const age = (now: Cursor) => now ? exact(reached() - now.since) : 0
```

| State | Owner | Written |
| --- | --- | --- |
| How fast time goes | `Node.timeScale` | When the pace changes |
| Which task runs, and when it began | The cell of the tree | When another task takes over |
| In which ticks the tree thinks | The game, in `turn` | Never by the tree |

## What a game writes

| A game wants to | It writes |
| --- | --- |
| Let a crowd think less often | `{ turn: Effect.map(Node.tick, tick => (tick + index) % 8 === 0) }` |
| Let an urgent one think at once | `hurt \|\| (tick + index) % 8 === 0` in the same place |
| Pause a node with its tree | `Node.timeScale(Effect.map(awake.get, on => on ? 1 : 0))` |
| Pause only the tree | The tree in a child node, and a scale on that child |

`{ while: awake.get }` no longer compiles, so nobody keeps an old pause without noticing. `Behavior.make` is not on npm yet (`alpha.2` has the old `Behavior.tree`), so only games built from `main` have to change. A pause now begins one tick later, because a scale is asked at the start of a tick.

## How it behaves

- **Time scale.** At 0 nothing is asked and no time goes by. Below and above 1, waits follow the scale, also in ticks without a turn.
- **`Node.unscaled`.** The tree goes with the time around the node, and so does what it cleans up. Before, the cleanup got a `Node.delta` of 0 when a handler of a stopped node called `restart`.
- **`restart`.** It cleans up at once, also between turns. The tree begins at its root in the next turn.
- **Modes.** The tree begins anew with the mode, as today.
- **Rollback and checkpoints.** The clock and the moment are both saved, so they come back together. A running wait writes nothing.
- **Old saves.** A save of `main` with a running tree is refused. No release wrote one.
- **Inspector.** It still shows `{ active, elapsed }`. A small hook, `shows`, turns the moment into ticks. The clock of `Node.timeScale` uses it too.

## Limits

- A wait can end late by up to one gap between turns. It is never early.
- No test is asked between turns, so a `when` that stops being so is noticed in the next one.
- An action that takes a step per run takes fewer steps. Let the tree decide, and move in `Node.process`. The time since the last turn is C4.
- To pause only the tree costs a child class of about six lines.

C4 fits on top. A scheduler can answer `turn`, and the cell does not change.

## How it was chosen

Three designs were made apart from each other, each with a prototype. Two of them came to this shape. A fourth model compared them.

| Design | What it did | Verdict |
| --- | --- | --- |
| A (Fable 5.2) | This shape | **The base.** It had the smallest change and the best docs. But `mind.elapsed` ran ahead by a tick before the turn of the tree, and the inspector showed a raw clock |
| C (Gemini 4 Neon) | This shape | The judge's pick. From it come `done`, the view of the inspector and the fix of `restart` |
| B (Opus 5.6) | `while` stays a pause, a new option `turn` skips ticks | Not taken. There would be two ways to pause, and an old `while` would still count visits. From it come the name `turn`, the crowd example and the test of an urgent tree |

The judge (Gemini 4 Neon, so the maker of C) preferred C as the base. With `done` and `shows` in A, the code is the same in all that matters. The judge also found that A and C lost a second press of Advance in the example meadow. That is fixed.

Also not taken: `every: "130 millis"`, because a crowd would think in the same tick, and conversion of old saves, because no release wrote any.

## What was checked

- The script of the issue gives 61, 62, 64 and 72.
- 300 random games with changing scales and gaps end each wait in the tick that plain sums of percents say.
- 200 random games without the option give the same numbers as `main`, to the last bit.
- Eight new sabotage rules, two of them for the timeline, break the change on purpose, and each is caught by its test.
- Types, docs build and the browser tests of the meadow, timelines, abilities and the inspector pass. 1508 of 1509 unit tests pass. "Packs the skill" fails on `main` too, because this pnpm refuses `pack --dry-run`.
- 1000 bees, measured on the prototype: 4.3 ms per tick against 4.5 on `main`, two runs each. Read that as no slower, because the example changed too.

## Also fixed: `Timeline`

What a `Timeline` or the cast of an `Ability` ran in `Node.unscaled` got a `Node.delta` of 0 while its node stood still. A timer there got the right one. It was the fault of `restart` in another module.

It was wrong the other way too: a timeline in the time of its node, played by an unscaled timer, got the delta of the timer. `inTime` in `time.ts` now holds the time that something was declared in, whoever runs it. `playback.ts` and `restart` both use it.
