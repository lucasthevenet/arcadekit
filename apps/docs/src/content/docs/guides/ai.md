---
title: "Statecharts and behavior trees"
topics: [ai]
---

Use a statechart to decide which mode is active and a behavior tree to decide what an agent does next. Either works alone. Build each definition once and give each agent its own immutable state. Both APIs run synchronously and measure time in simulation ticks.

## React to events and timers

This weather chart accepts events declared with the same `Event.make` as scene facts. A light shower enters drizzle directly. A heavier one enters the default child of `Wet`. Both children inherit the parent's response to `Clear`.

```ts
import { Schema } from "effect"
import { Event } from "arcadekit"
import { Statechart } from "arcadekit/ai"

class Shower extends Event.make("Shower", { strength: Schema.Int }) {}
class Clear extends Event.make("Clear") {}

const Sky = Statechart.make({
  name: "Sky", initial: "Sunny", events: [Shower, Clear],
  states: {
    Sunny: { on: { Shower: [{ target: "Drizzle", when: e => e.strength < 2 }, "Wet"] } },
    Wet: { initial: "Rain", on: { Clear: "Sunny" } },
    Rain: { parent: "Wet", after: { ticks: 240, target: "Drizzle" } },
    Drizzle: { parent: "Wet", after: { ticks: 120, target: "Sunny" } }
  }
})

const start = Sky.send(Sky.initial(), new Shower({ strength: 3 }))
const sky = Sky.step(start.state).state
Sky.matches(sky, "Wet") // true
sky.value // "Rain"
sky.elapsed // 1
```

`send` consumes one event without advancing timers. It tries guards in order from the active leaf up through its parents. Guards receive the narrowed event and current state. A string target is unconditional. The first match wins. `step` advances all active timers once. If several expire together the deepest one wins, and an overdue parent still active on the next tick can fire then.

Both calls return `{ state, exited, entered }`. Exits run from the leaf out and entries from the outside in. Consume these lists in your scene to produce facts. A sibling switch preserves the parent's elapsed time. Explicitly targeting an active state re-enters it and resets its timer. Each chart has one active leaf. Use separate charts for independent modes.

## Choose work and handle interruptions

An agent's `board` is the data it remembers across ticks. The optional `input` supplies observations for this tick. This bee pauses work in wet weather. In dry weather it waits two ticks and adds one unit of honey on the third.

```ts
import { Behavior } from "arcadekit/ai"

const Bee = Behavior.tree({
  name: "Bee", board: Schema.Struct({ honey: Schema.Int }), input: Schema.Boolean
}, b => b.priority(
  b.when(({ input }) => input, b.action("Shelter", $ => $.running())),
  b.sequence(
    b.wait("Gather", 2),
    b.action("Deposit", $ => $.success({ honey: $.board.honey + 1 }))
  )
))

const first = Bee.step(Bee.initial({ honey: 0 }), false)
const next = Bee.step(first.state, Sky.matches(sky, "Wet"))
next.state.active // "Shelter"
next.interrupted // "Gather"
```

| Builder | Rule |
| --- | --- |
| `b.action(name, run)` | Return `$.running()`, `$.success()` or `$.failure()`. Pass a replacement board to any of the three. Later nodes in the same tick see the update. |
| `b.condition(name, test)` | Succeed or fail immediately according to a boolean predicate. |
| `b.wait(name, ticks)` | Stay running for the given number of ticks, then succeed on the next visit. |
| `b.sequence(...children)` | Run in order until one fails or stays running. Resume at the running child next tick. |
| `b.selector(...children)` | Try alternatives until one succeeds or stays running. Resume at the running child next tick. |
| `b.priority(...children)` | Try alternatives from the beginning every tick so earlier branches can interrupt later ones. |
| `b.when(test, child)` | Recheck a guard every visit, including while the child is running. A false guard fails the branch. |
| `b.invert(child)` | Exchange success and failure. Preserve running work. |

Use unique leaf names in a tree. A step returns `status`, `visited`, `interrupted` and the next `state`. Each leaf runs at most once per step. `$.elapsed` counts prior consecutive ticks running that leaf, starting at zero. A skipped running leaf loses its progress and appears in `interrupted`. Board changes persist. Store any work that must survive interruption on the board. A completed tree starts at the root on its next step.

Put `Sky.schema` and `Bee.schema` in a scene model, `Component.value` or `Resource.make`. Checkpoints store active states, timers, the running leaf and the board. Keep callbacks pure and pass changing observations explicitly so rollback can repeat each decision. Bump the scene version when changing the meaning of saved states or leaf names.

Run `pnpm run test:ai` to verify a 610-tick recording in Chromium, seek into two active tasks and exercise the controls. `pnpm run bench:ai` measures 1,000 independent statecharts and behavior trees over 300 ticks and checks a second run from a checkpoint. The timed loop includes steering and excludes rendering, ECS and serialization.
