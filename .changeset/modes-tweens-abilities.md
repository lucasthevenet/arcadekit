---
"arcadekit": minor
---

Statecharts, timelines and abilities are now part of a node. It saves them, moves them on and rolls them back by itself, so nothing has to be stepped.

`Mode.make` gives a node modes. What a mode declares is there only while it is on: its state, children, timers and handlers, what it captures, and on a page what it draws, loads and forks.

```ts
import { Effect } from "effect"
import { Input, Mode, Node } from "arcadekit"

const Senses = Input.actions("Senses", { Seen: Input.button() })

class Guard extends Node.Service<Guard>()("Guard", {
  make: Effect.gen(function*() {
    const x = yield* Node.state(0)
    const mood = yield* Mode.make<{ Calm: void; Chase: { readonly speed: number } }>()("Mood", "Calm", mood => ({
      Calm: Node.connect(Input.pressed(Senses.Seen), () => mood.go("Chase", { speed: 3 })),
      Chase: Effect.fn(function*({ speed }) {
        yield* Node.process(x.update(x => x + speed))
        yield* Node.after("2 seconds", mood.go("Calm"))
      })
    }))
    return { mood: mood.now, x: x.get }
  })
}) {}
```

- **Statecharts.** Replace `Statechart.make` from `arcadekit/ai` with `Mode.make` from `arcadekit`. A transition is `mood.go(…)` in a handler or a timer of the mode, and a child state is a `Mode.make` in the body of its parent.
- **Timelines.** Replace `Timeline.define` with `yield* Timeline.make({ from, play })`, `Tween.to` in it with `Timeline.to`, and a cue with `Timeline.call(effect)`. Remove the calls to `advance` and `sample`. `entrance.values.x` is smooth between two ticks. Times are durations such as `"400 millis"`.
- **Tweens.** `Tween.make(0)` is a value that glides from where it is to where it is sent. `Tween.sample` stays.
- **Abilities.** Replace `Ability.define` with `yield* Ability.make<{ Storm: void }>()("Spells", { pools, groups }, …)`. `windup`, `channel` and `recovery` become a `cast`, which is a timeline, and a pulse becomes a `Timeline.call` in it. `cast` is an Effect that fails with an `Ability.Refusal`.

The [upgrade guide](https://arcadekit.dev/guides/migration/#modes-timelines-and-abilities) lists every name.
