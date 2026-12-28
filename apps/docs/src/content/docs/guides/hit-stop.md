---
title: "Hit stop"
topics: [combat]
---

When a blow lands, a fighting game stands still for a moment. The player sees that it landed, and the knockback that follows feels stronger. `HitStop.make` gives a node such a stop. It counts ticks, so it is saved, rolled back and replayed with the match.

```ts
import { Effect } from "effect"
import { Input, Node } from "arcadekit"
import { HitStop } from "arcadekit/combat"

const Pad = Input.actions("Pad", { Punch: Input.button() })

class Fighter extends Node.Service<Fighter>()("Fighter", {
  make: Effect.fnUntraced(function*({ at }: { readonly at: number }) {
    const x = yield* Node.state(at), speed = yield* Node.state(0)
    yield* Node.process(Effect.gen(function*() {
      const dt = yield* Node.delta, now = yield* speed.get
      yield* x.update(x => x + now * dt)
      yield* speed.set(now * 0.9)
    }))
    const stop = yield* HitStop.make({ release: (knock: number) => speed.update(speed => speed + knock) })
    return { x: x.get, stop }
  })
}) {}

class Ring extends Node.Service<Ring>()("Ring", {
  make: Effect.gen(function*() {
    const red = yield* Fighter.add("Red", { at: 0 }), blue = yield* Fighter.add("Blue", { at: 30 })
    yield* Node.connect(Input.pressed(Pad.Punch), () =>
      blue.stop.hit({ for: "130 millis", by: red.stop, knock: 400 }))
    return { red: red.x, blue: blue.x }
  })
}) {}
const Game = Node.simulation(Ring, { input: [Pad], players: 1 })
```

Say `hit` to the target, and pass the stop of the attacker as `by`. Both stand still from the next tick on, with everything below them: their timers, abilities, animations and bodies. The rest of the match goes on. A trap has no stop of its own, so leave `by` out.

## Throw the target when it goes on

Do not push the target next to `hit`. Pass the push as `knock`, and do it in `release`. It runs in the last tick that stands still, so the first tick that moves has all of it.

`release` runs as the node that was hit. It can read the stick with `Input.read`, so a player can lean against the blow while everything is still. With a body, use `body.push(knock)`.

A knock is saved with the match. Pass a `schema` if it holds something that JSON does not, such as an `Option`.

## Shorten hits that follow each other

A long combo with full stops takes the pace out of a fight. So each further hit keeps 0.7 of the stop before it. A stop of 8 ticks becomes 6, 4 and 3, and after half a second without a hit the next one is a full one again. That time counts only while the node moves.

```ts
class Boss extends Node.Service<Boss>()("Boss", {
  make: Effect.gen(function*() {
    const stop = yield* HitStop.make({ keeps: 0.5, within: "1 second" })
    return { stop }
  })
}) {}
```

- **A node counts the hits that it takes and those that it lands apart.** An attacker who runs through three enemies stops for less each time. A fighter who took a combo still has a full stop for the first hit back.
- **A hit lasts for the shorter of what both sides allow.** To never shorten, set `keeps: 1` on both.
- **Hits in one tick count once.** A swing through three enemies is one hit for the attacker.
- **Stops do not add up.** When a second hit lands during a stop, the longer of the two counts.

For a last blow that always lasts, `hold` both sides before the hit. Nothing shortens a `hold`.

```ts
const finish = (attacker: HitStop.HitStop<number>, target: HitStop.HitStop<number>) => Effect.gen(function*() {
  yield* attacker.hold("400 millis")
  yield* target.hold("400 millis")
  yield* target.hit({ for: "400 millis", by: attacker, knock: 900 })
})
```

## Show it on the page

The camera, the shake and the sparks belong to the page. `pace` is 0 while the fighter stands still, so a view can stop with it. `left` says how many seconds remain, for a shake that fades.

```ts
import { Browser, Draw2D, Node2D } from "arcadekit/browser"

class FighterView extends Node.Service<FighterView>()("FighterView", {
  make: Effect.fnUntraced(function*({ x, stop }: Node.Observed<typeof Fighter>) {
    yield* Node2D.place(Effect.gen(function*() {
      const tick = yield* Node.tick, left = yield* stop.left
      return { x: (yield* x) + Math.sin(tick * 2) * left * 20, y: 90 }
    }))
    yield* Draw2D.Rect.add("Body", { width: 16, height: 32, fill: 0xffffff })
  })
}) {}
```

## Know the limits

- **A stopped fighter still hears its player.** A press during the stop arrives at once, and so does the first step of an ability that it casts. To refuse it, ask whether `stop.left` is above 0.
- **A stop cannot be cut short.** To cancel a move out of a stop, build one on [`Node.timeScale`](/guides/time-scale/#stop-the-fighters-when-a-hit-lands).
- **A hit in the last tick of a stop** starts a new stop, but the knock of the first one may already be released. The body then moves when the new stop ends.
- **Your own `Node.process` does not run during a stop.** For a slow motion around the fight, multiply by [`Node.delta`](/guides/time-scale/).
