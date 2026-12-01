---
"@arcadekit/effect-ui": minor
---

`@arcadekit/effect-ui` is a new package: it plays arcadekit games in an Effect UI app. `Arcade.Canvas<Self>()(key, { game, args, options, layer, devices, backdrop })` makes the service of a canvas that hosts the runs of a game:

- `Screen.mount({ run, paused })` goes on the canvas a component draws. The canvas makes its `layer`, such as its renderer, once, and keeps it for as long as it lives. It plays the run that `run` names, paused while `paused`, and a new `run` replaces the run with another on the same canvas and layer. With `run` null, it plays the `backdrop`, if any. It hands the view the cause of each run that fails.
- `Screen.view(name, View, f, { every })` is a Subscription of a view of the run: its value now, then each new value, as messages, and with `every` at most one a period, the latest.
- `Screen.events(name, Event, f)` is a Subscription of the run's events, each once.
- `Screen.send(Action, payload)` is a Command that sends an action to the run.
- `Screen.run` is the run, for a Command of the game's own.

A component provides `Screen.layer` once per instance. `@effect/ui` is a peer dependency, and the package is built and tested with the snapshot `https://pkg.pr.new/Effect-TS/ui/@effect/ui@9a74c82`. `examples/page` is built with it, and `pnpm --filter @arcadekit/example-page check` plays the built page in Chromium.
