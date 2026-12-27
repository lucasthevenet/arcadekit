---
title: "Abilities"
topics: [abilities]
---

An ability has a price and a cast. The price is what it costs, how long it cools down and how many charges it has. The cast is a [timeline](/guides/timeline/) that plays while the node is busy with it. `Ability.make` gives a node a set of them. The node casts one at a time.

This drone can boost, and it can land on a pad. Landing takes energy and goes down in three steps.

```ts
import { Effect } from "effect"
import { Input, Message, Node } from "arcadekit"
import { Ability } from "arcadekit/abilities"
import { Timeline } from "arcadekit/timeline"

const Pad = Input.actions("Pad", { Boost: Input.button(), Land: Input.button(), Stop: Input.button() })
class Refused extends Message.make("Refused", { reason: Ability.Refusal }) {}

class Drone extends Node.Service<Drone>()("Drone", {
  make: Effect.gen(function*() {
    const x = yield* Node.state(0), height = yield* Node.state(3)
    const flight = yield* Ability.make<{ Boost: { readonly by: number }; Land: void }>()("Flight", {
      pools: { energy: { max: 8 } },
      groups: { wings: "250 millis" }
    }, flight => ({
      Boost: {
        group: "wings", charges: { max: 2, every: "3 seconds" },
        cast: ({ by }) => Timeline.call(x.update(x => x + by))
      },
      Land: {
        group: "wings", cost: { energy: 3 }, cooldown: "10 seconds",
        cast: Timeline.sequence(
          Timeline.wait("500 millis"),
          Timeline.repeat(3, Timeline.sequence(
            Timeline.call(height.update(height => height - 1)), Timeline.wait("200 millis")
          )),
          Timeline.call(flight.pools.energy.add(1))
        )
      }
    }))
    const refused = Effect.catch((reason: Ability.Refusal) => Node.announce(new Refused({ reason })))
    yield* Node.connect(Input.pressed(Pad.Boost), () => refused(flight.cast("Boost", { by: 40 })))
    yield* Node.connect(Input.pressed(Pad.Land), () => refused(flight.cast("Land")))
    yield* Node.connect(Input.pressed(Pad.Stop), () => flight.cancel)
    yield* Node.every("2 seconds", flight.pools.energy.add(1))
    return { x: x.get, height: height.get, energy: flight.pools.energy.get, casting: flight.casting }
  })
}) {}

const DroneGame = Node.simulation(Drone, { input: [Pad], emits: [Refused], players: 1 })
```

Name the abilities in the type, with the data each is cast with or `void`. `Land` waits half a second, which is its windup. Each step is a call. The last 200 milliseconds are its recovery, because the drone can cast again when the timeline ends.

This game has one player. With more, add a drone for each with [`Player.each`](/guides/nodes/#give-each-player-a-branch), and it hears only the buttons of its own.

## Set a price

| Rule | What it does |
| --- | --- |
| `cost: { energy: 3 }` | Takes this from each pool. All of it is there, or nothing is taken |
| `cooldown: "10 seconds"` | It can be cast again that long after it was cast |
| `group: "wings"` | Casting it makes every ability of the group cool down, for the time in `groups` |
| `charges: { max: 2, every: "3 seconds" }` | It can be cast twice in a row, and one charge comes back every three seconds. Leave out `every` when only `grant` gives one back |
| `interruptible: false` | `cancel` does not stop it |

A pool starts full, unless you give it a `start`. The cast spends at once, and all of these times go on while it plays. A charge that is on its way comes when it was going to, also when another is used.

A cost of a pool that is not there, and a group that is not there, are type errors.

## Cast and refuse

`flight.cast("Land")` starts at once. What stands at the start of the timeline has run when it is done, so a boost moves the drone in the tick of the press. Everything after that goes with the ticks from the next one on.

A cast that is not possible fails with an `Ability.Refusal`, and TypeScript makes you handle it. Nothing is spent then.

| Refusal | Why |
| --- | --- |
| `Busy` | An ability is being cast. `ability` says which |
| `Cooldown` | It cools down, or its group does |
| `NoCharges` | There is none left |
| `TooExpensive` | A `pool` has less than the cast `needs` |

The first three have `left`, the seconds until that is over. It is `null` when time alone does not help. `Ability.Refusal` is a schema, so a message can carry one, as `Refused` does above. Use `Effect.ignore` where a refusal does not matter.

Check the other rules of the game before you cast, such as the range or who may be hit. Check a target again in the call that hits it, because it may have moved or gone by then. Remember a target by its `Node.self`, which is plain data.

## Show them

These are Effects, so a [follower or a view](/guides/page/) can read them when `make` returns them.

| Read | Get |
| --- | --- |
| `flight.casting` | The `ability`, its `data`, and the seconds `at` and `left`. Nothing when it is idle |
| `flight.refusal("Land")` | Why it cannot be cast now, or nothing. A button is ready when this is nothing |
| `flight.charges("Boost")` | The `count`, the `max`, and in how many seconds the `next` one comes |
| `flight.pools.energy.get` | What the pool holds |
| `flight.ended` | A signal with the `ability` and whether it was `completed` or cancelled |

`flight.pools.energy.add(-2)` takes some away, and `flight.grant("Boost")` gives a charge back.

## Add something for the time of a cast

A cast can also be an Effect that gives a timeline. It is the body of a [mode](/guides/modes/), so what it declares is there while the ability is cast, and ends with it.

This shield stands for as long as its button is held.

```ts
const Arms = Input.actions("Arms", { Raise: Input.button() })

class Shield extends Node.Service<Shield>()("Shield", { make: Effect.void }) {}

class Knight extends Node.Service<Knight>()("Knight", {
  make: Effect.gen(function*() {
    const arms = yield* Ability.make<{ Block: void }>()("Arms", { pools: { stamina: { max: 5 } } }, arms => ({
      Block: {
        cooldown: "1 second",
        cast: Effect.gen(function*() {
          yield* Shield.add("Shield")
          yield* Node.every("1 second", arms.pools.stamina.add(-1))
          yield* Node.process(Effect.gen(function*() {
            const { Raise } = yield* Input.read(Arms), stamina = yield* arms.pools.stamina.get
            if (!Raise || stamina === 0) yield* arms.cancel
          }))
          return Timeline.wait("Infinity")
        })
      }
    }))
    yield* Node.connect(Input.pressed(Arms.Raise), () => Effect.ignore(arms.cast("Block")))
    return { casting: arms.casting, stamina: arms.pools.stamina.get }
  })
}) {}
```

To interrupt a cast from outside, such as when the knight is hit, call `arms.cancel`. It says whether there was one to stop. Cancelling gives back no cost, charge or cooldown.

A knight that cannot cast while it is stunned makes its abilities in the node, and connects the buttons in a mode of its own:

```ts
import { Mode } from "arcadekit"

class Squire extends Node.Service<Squire>()("Squire", {
  make: Effect.gen(function*() {
    const arms = yield* Ability.make<{ Jab: void }>()("Arms", {}, () => ({
      Jab: { cooldown: "500 millis", cast: Timeline.wait("200 millis") }
    }))
    const stance = yield* Mode.make<{ Ready: void; Stunned: void }>()("Stance", "Ready", stance => ({
      Ready: Node.connect(Input.pressed(Arms.Raise), () => Effect.ignore(arms.cast("Jab"))),
      Stunned: Effect.gen(function*() {
        yield* Mode.enter(arms.cancel)
        yield* Node.after("1 second", stance.go("Ready"))
      })
    }))
    return { stun: stance.go("Stunned"), casting: arms.casting }
  })
}) {}
```

Run `pnpm run test:abilities` to check channel cancellation in Chromium and verify a Node replay with two mid-cast seeks. `pnpm run bench:abilities` steps 512 actors for 300 ticks and checks the final state after restoring a checkpoint. Timings exclude rendering and serialization.
