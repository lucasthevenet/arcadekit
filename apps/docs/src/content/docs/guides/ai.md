---
title: "Behavior trees"
topics: [ai]
---

A behavior tree decides what an agent does next. It tries plans in the order you give them, so a more urgent one can interrupt another. Build the tree once and give each agent its own immutable state. A tree runs synchronously and measures time in simulation ticks.

An agent with a few clear ways to act, such as a guard that is calm or chases, needs no tree. Give it [modes](/guides/modes/). The two work together, as in the [last example](#keep-it-in-a-node).

## Choose work and handle interruptions

An agent's `board` is the data it remembers across ticks. The optional `input` supplies observations for this tick. This bee pauses work in wet weather. In dry weather it waits two ticks and adds one unit of honey on the third.

```ts
import { Schema } from "effect"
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
const next = Bee.step(first.state, true)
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

## Keep it in a node

A node holds the state of a tree in `Node.state` and steps it once per tick. This hive works in every kind of weather. At night, which is a [mode](/guides/modes/), it does not.

```ts
import { Effect } from "effect"
import { Mode, Node } from "arcadekit"

class Hive extends Node.Service<Hive>()("Hive", {
  make: Effect.gen(function*() {
    const bee = yield* Node.state(Bee.initial({ honey: 0 }), { schema: Bee.schema })
    const wet = yield* Node.state(false)
    yield* Node.every("20 seconds", wet.update(wet => !wet))
    yield* Mode.make<{ Day: void; Night: void }>()("Light", "Day", light => ({
      Day: Effect.gen(function*() {
        yield* Node.after("60 seconds", light.go("Night"))
        yield* Node.process(Effect.gen(function*() {
          const rain = yield* wet.get
          yield* bee.update(state => Bee.step(state, rain).state)
        }))
      }),
      Night: Node.after("30 seconds", light.go("Day"))
    }))
    return { honey: Effect.map(bee.get, state => state.board.honey) }
  })
}) {}
```

A tree can also play the game as a person does. Step it in `Input.drive`, and turn what it decides into the controls of a player. See [Let a bot play](/guides/input/#let-a-bot-play).

In an ECS world, use the same schema in `Component.value` or `Resource.make`. Checkpoints store the running leaf, its time and the board. Keep callbacks pure and pass changing observations explicitly so rollback can repeat each decision. With the schema, a save that holds a leaf the game does not have is refused. When you change what a leaf means, give it another name.

Run `pnpm run test:ai` to verify a 610-tick recording in Chromium, seek into two active tasks and exercise the controls. `pnpm run bench:ai` measures 1,000 agents that each have modes and a behavior tree over 300 ticks and checks a second run from a checkpoint.
