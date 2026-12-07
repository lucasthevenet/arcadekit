---
"@arcadekit/effect-ui": minor
---

`@arcadekit/effect-ui` is a new package: it plays arcadekit games in an Effect UI app. A run of a game alone, a session with other machines, a replay and a test's game are read the same way.

`Arcade.make(key, protocol)` makes the bridge of what the UI and the game share, with no game and no DOM: a member for each view, event, signal and action of the protocol, by its name.

- `Play.Hud.watch(f, { every })` is a Subscription of a view: its value now, then each new value, as messages, and with `every` at most one a period, the latest.
- `Play.Hud.query({ every })` is an entry of a component's `queries`: its view reads the value as `h.queries.hud`, with nothing in the Model. While no run plays, the value is the view's initial one. The game computes the view while a component reads it. A view's query is one entry of a mounted root, so two stages of one bridge side by side in one root read the same one.
- `Play.Caught.on(f)` is a Subscription of an event or a signal, each once.
- `Play.Start.make(payload)` is a Command that sends an action to the run that plays. It waits for a run, sends nothing back, and dies on a payload the action's schema refuses.
- `Play.Start.rejected(f)` is a Subscription of the action's refusals by its handler, with the payload and the error typed.
- `Play.layer` is the stage the runs play on, one per component instance. `Play.layerOf(game.ui)` puts a test's game on it, so a page's own component runs over a game the test steps.

The Subscriptions, queries and Commands follow the stage from one run to the next. An entry named `layer` or `layerOf` doesn't compile.

`Arcade.canvas(name, { bridge, args, start, layer, devices, backdrop })` makes the mount of a canvas that plays runs on the bridge's stage:

- `start(args)` is any Effect that hands back a run, as `Driver.start` does: a game alone, with `Seed.withSeed`, or a session connected to its transport, in a `switch` over the args. Its run's bridge takes every action of the protocol, or it doesn't compile. A run whose game lists no `View.plugin` ends at once with a defect that names the canvas.
- `Stage.mount({ run, paused })` goes on the canvas a component draws. The canvas makes its `layer`, such as its renderer, once, and keeps it for as long as it lives. It plays the run that `run` names, paused while `paused`, and a new `run` replaces the run with another on the same canvas and layer. With `run` null, it plays the `backdrop`, if any. It hands the view the cause of each run that ends, typed by what `start`, the run, the layer and the backdrop fail with, and requires what `start` needs beside what the layer gives.
- The devices are made first, and the layer is made with them. A run follows the display around the UI, unless `start` provides `Browser.layerDisplay({ whenHidden: "play" })`, as a session that plays on in a hidden tab does.
- `Stage.run` is the run that plays now, for a Command of the game's own.
- `Stage.follow(name, (run) => stream, f)` is a Subscription of what is the run's and not its game's, such as the peers a session waits for.

`@effect/ui` is a peer dependency, and the package is built and tested with the snapshot `https://pkg.pr.new/Effect-TS/ui/@effect/ui@9a74c82`. `examples/page` is built with it, and `bun run --filter @arcadekit/example-page check` plays the built page in Chromium.
