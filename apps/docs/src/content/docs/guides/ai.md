---
title: "Behavior trees"
topics: [ai]
---

A behavior tree decides what a node does next. It tries plans in the order you give them, so a more urgent one can interrupt another. The tree belongs to a node, and its tasks do what any handler of that node can do.

A node with a few clear ways to act, such as a guard that is calm or chases, needs no tree. Give it [modes](/guides/modes/). The two work together, because [a mode can have a tree](#give-a-mode-a-tree).

## Choose what to do next

A behavior tree is made of tasks. Each task is an Effect that says how it went: `"Success"`, `"Failure"`, or `"Running"` to go on with it in the next tick. A task that gives nothing has succeeded.

This bee works in dry weather and hides from the rain. It asks the meadow above it whether it rains.

```ts
import { Effect } from "effect"
import { Node, Node2D } from "arcadekit"
import { Behavior } from "arcadekit/ai"

class Meadow extends Node.Contract<Meadow, { readonly wet: Effect.Effect<boolean> }>()("Meadow") {}

class Bee extends Node.Service<Bee>()("Bee", {
  make: Effect.gen(function*() {
    const place = yield* Node2D.place({ x: 0, y: 0 })
    const honey = yield* Node.state(0)
    const fly = Effect.fnUntraced(function*(to: number) {
      const { x } = yield* place.get, left = to - x
      yield* place.update(at => ({ ...at, x: x + Math.sign(left) * Math.min(4, Math.abs(left)) }))
      return Math.abs(left) <= 4 ? "Success" : "Running"
    })

    const mind = yield* Behavior.make(Behavior.priority(
      Behavior.when(Effect.flatMap(Meadow, meadow => meadow.wet),
        Behavior.action("Hide", Effect.as(fly(0), "Running"))),
      Behavior.sequence(
        Behavior.action("Fly", fly(200)),
        Behavior.wait("Gather", "1 second"),
        Behavior.action("Return", fly(0)),
        Behavior.action("Deposit", honey.update(n => n + 1))
      )
    ))
    return { honey: honey.get, doing: mind.active }
  })
}) {}

const MeadowScene = Node.implement(Meadow, {
  make: Effect.gen(function*() {
    const wet = yield* Node.state(false)
    yield* Node.every("20 seconds", wet.update(wet => !wet))
    const bee = yield* Bee.add("Bee")
    return { wet: wet.get, honey: bee.honey }
  })
})
```

`Behavior.make` gives the node its tree, and the node goes through it once per tick. What the bee remembers is ordinary state of the bee, such as its place and its honey. The tree itself only remembers which task runs and when it began.

| Task | Rule |
| --- | --- |
| `Behavior.action(name, effect)` | Do something. Give it a function to learn how many seconds ago it began, which is zero at first. |
| `Behavior.wait(name, "1 second")` | Stay running for this long in the time of the node, then succeed. |
| `Behavior.condition(test)` | Succeed or fail at once. In a sequence it is asked once, when its turn comes. |
| `Behavior.sequence(...tasks)` | Run in order until one fails. Go on with the running task in the next tick. |
| `Behavior.selector(...tasks)` | Try in order until one does not fail. Go on with the running task in the next tick. |
| `Behavior.priority(...tasks)` | Try in order until one does not fail, from the first one on every tick. So a task interrupts those after it. |
| `Behavior.when(test, task)` | Run a task only while this is so. It is asked on every tick, also while the task runs. |
| `Behavior.ensuring(task, effect)` | Do something when a task that has begun is over, however it ended. |

A test is an Effect that gives a boolean. The names in one tree have to differ, and each task runs at most once per tick. When the tree comes to its end it begins again in the next tick.

### Handle interruptions

An interrupted task begins anew the next time, so keep progress that has to survive in a state of the node. The bee above flies out again after the rain.

Clean up in `Behavior.ensuring`. It runs when the task succeeds, fails or is interrupted, but not when the node itself ends.

```ts
class Knight extends Node.Service<Knight>()("Knight", {
  make: Effect.gen(function*() {
    const shield = yield* Node.state(false), hurt = yield* Node.state(false)
    const mind = yield* Behavior.make(Behavior.priority(
      Behavior.when(hurt.get, Behavior.wait("Flee", "3 seconds")),
      Behavior.ensuring(
        Behavior.sequence(Behavior.action("Raise", shield.set(true)), Behavior.wait("Block", "2 seconds")),
        shield.set(false)
      )
    ))
    return { shield: shield.get, hit: hurt.set(true), doing: mind.active }
  })
}) {}
```

When a task of a `priority` takes over, its first tick comes before the cleanup of the task it interrupts. When a `when` stops its own task, the cleanup comes first.

Often no cleanup is needed. What depends only on the running task can be read from `mind.active`, such as a picture that shows the shield while the knight blocks. `mind.elapsed` gives the seconds since it began.

### Give a mode a tree

What a [mode](/guides/modes/) declares is there only while the mode is on, and so is its tree. This guard walks its rounds by day and sleeps at night. Every morning the tree begins at its root.

```ts
import { Mode } from "arcadekit"

class Guard extends Node.Service<Guard>()("Guard", {
  make: Effect.gen(function*() {
    const rounds = yield* Node.state(0)
    const duty = yield* Mode.make<{ Day: void; Night: void }>()("Duty", "Day", duty => ({
      Day: Effect.gen(function*() {
        yield* Behavior.make(Behavior.sequence(
          Behavior.wait("Walk", "3 seconds"),
          Behavior.action("Report", rounds.update(n => n + 1))
        ))
        yield* Node.after("60 seconds", duty.go("Night"))
      }),
      Night: Node.after("30 seconds", duty.go("Day"))
    }))
    return { duty: duty.now, rounds: rounds.get }
  })
}) {}
```

A mode that ends does not run what its tree has in `Behavior.ensuring`. Keep a state that only matters in the mode in the mode itself, or set it in the `Mode.enter` of the next one. A task may call `duty.go` too. The tree then goes through the rest of that tick, so let it be the last task of its sequence.

### Know what a mind can do

- **Two things at once.** Give the node two trees, or give a child a tree of its own.
- **A cooldown.** Declare a `Node.timer` and ask it in a guard: `Behavior.when(Effect.map(cooldown.left, left => left === 0), attack)`.
- **Chance.** Use `Random` from Effect in a test or an action. It is that of the match, so every machine draws the same.
- **Think less often.** Say in which ticks the tree has a turn, with `turn`. See [Let a crowd think less often](#let-a-crowd-think-less-often).
- **A pause.** Stop the time of the node with [`Node.timeScale`](/guides/time-scale/). Its tree stands still with it, and goes on with the same task where it was. `turn` is no pause, because time goes on while the tree does not think.
- **Count turns and not time.** Keep the count in a `Node.state`, and let an action add to it.
- **A new start.** `mind.restart` interrupts what runs and begins at the root in the next tick. Any handler may ask for it, also another node that you offer it to.
- **One tree for several classes.** A tree holds nothing of its node. Write it outside of `make` when its tasks find their node with `yield* Guard`.

### Know what time a tree has

A tree has the time of its node, as a `Node.timer` has. `Behavior.wait`, the seconds an action is given and `mind.elapsed` all read that one clock.

| What happens | What the tree does |
| --- | --- |
| A [`Node.timeScale`](/guides/time-scale/) of 0 on the node or above it | It stands still. No task runs, and no time goes by for it. |
| A scale of 0.5, or of 2 | A wait of one second takes two seconds of the match, or half a second. |
| `turn` is false in some ticks | No task runs in them. Time goes on, so a wait of one second still takes one second. The tree learns that it is over when it thinks next. |
| The tree is declared in `Node.unscaled` | It goes with the time around the node. |

To stop the tree and nothing else of the node, give the tree a child of its own and stop the time of that child. Its tasks ask the node above for what they need, as the bee asks the meadow.

```ts
class Mind extends Node.Service<Mind>()("Mind", {
  make: Effect.gen(function*() {
    const mind = yield* Behavior.make(Behavior.sequence(Behavior.wait("Aim", "1 second"), Behavior.action("Strike", Effect.void)))
    return { doing: mind.active }
  })
}) {}

class Golem extends Node.Service<Golem>()("Golem", {
  make: Effect.gen(function*() {
    const dazed = yield* Node.state(false)
    const mind = yield* Node.box("Head", Node.timeScale(Effect.map(dazed.get, dazed => dazed ? 0 : 1)), Mind.add("Mind"))
    return { doing: mind.doing, daze: dazed.set(true), recover: dazed.set(false) }
  })
}) {}
```

### Let a crowd think less often

A crowd does not have to decide on every tick. `turn` says in which ticks a tree thinks. Give each agent a number, so that they do not all think in the same tick, and let an urgent one think at once.

```ts
class Zombie extends Node.Service<Zombie>()("Zombie", {
  make: Effect.fnUntraced(function*({ index }: { readonly index: number }) {
    const hurt = yield* Node.state(false)
    const mind = yield* Behavior.make(Behavior.priority(
      Behavior.when(hurt.get, Behavior.action("Flinch", hurt.set(false))),
      Behavior.sequence(Behavior.wait("Listen", "1 second"), Behavior.action("Groan", Effect.void))
    ), { turn: Effect.zipWith(Node.tick, hurt.get, (tick, hurt) => hurt || (tick + index) % 8 === 0) })
    return { doing: mind.active, hit: hurt.set(true) }
  })
}) {}
```

- **A wait can end late, and never early.** The tree learns that it is over when it thinks next, here up to 7 ticks later.
- **No test is asked in between.** A `Behavior.when` that is no longer so is noticed when the tree thinks next, and the cleanup in `Behavior.ensuring` runs then.
- **Let the tree decide, and move in `Node.process`.** An action that takes a step each time it runs takes fewer steps.

A tree can also play the game as a person does. Let its tasks set a state of the bot, and give that state to `Input.drive`. See [Let a bot play](/guides/input/#let-a-bot-play).

## Save, replay and crowds

A checkpoint holds the running task of each tree and where the clock of its node stood when that task began. So a tree writes nothing while a task runs. A save that names a task the tree does not have is refused. When you change what a task means, give it another name. The [inspector](/guides/inspector/) shows the running task and how many ticks ago it began, under the name that the node offers `mind.active` as.

We measured about 5 milliseconds per tick for a thousand bees that each have a tree. For larger crowds use an [ECS world](/guides/ecs/), where a system decides for all rows at once. Behavior trees do not run in systems, because a task needs a node.

Run `pnpm run test:ai` to verify a 610-tick recording in Chromium, seek into two active tasks and exercise the controls. `pnpm run bench:ai` measures 1,000 agents that each have modes and a behavior tree over 300 ticks and checks a second run from a checkpoint.
