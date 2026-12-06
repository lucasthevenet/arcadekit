---
"arcadekit": minor
"@arcadekit/net": minor
---

What a game played on several machines needs is a package of its own, `@arcadekit/net`, which builds on `arcadekit` as `@arcadekit/three` does, by its entries alone: `import { Session, Transport } from "@arcadekit/net"`, and each module as an entry of its own, `@arcadekit/net/Session`. A game with one player installs none of it, and a relay server imports `@arcadekit/net/Relay`, which imports Effect and nothing else. The modules do what they did.

`App.steer(game, options)` makes an app that its maker steps, as a session steps its own, and returns its reins, `App.Reins`: the app, as an `App.Steered`, with `deliver`, `tick` and `close`. Its options, `App.SteerOptions`, are how the game starts, as `App.make` takes it, with `me`, who plays at this machine, and `issued`, which receives each action issued from outside in place of the queue. Without `issued`, such an action is queued for the next tick, with `me` as who issued it. `Timeline.rerun(reins, delta)` runs a tick of a steered app twice from the same moment, and succeeds with the tick and the first system after which the two runs differ, `Timeline.Differed`, or with undefined when they ran the same. `Session.syncTest` runs each tick with it.

On a steered app, `app.tick`, `app.dispatch`, `app.dispatchByName`, `app.enqueueByName` given an issuer, and `Save.load` die as they did, with a message that says only the reins run a tick or say on which tick an action applies, and names what to call instead. It said a session had taken the app over.

**Breaking**

- `arcadekit/Net` is `@arcadekit/net`: `npm install @arcadekit/net`, then `import { Session, Transport } from "@arcadekit/net"`.
- `arcadekit/Net/Drift`, `arcadekit/Net/Lobby`, `arcadekit/Net/Message`, `arcadekit/Net/Relay`, `arcadekit/Net/Session` and `arcadekit/Net/Transport` are `@arcadekit/net/Drift`, `@arcadekit/net/Lobby`, `@arcadekit/net/Message`, `@arcadekit/net/Relay`, `@arcadekit/net/Session` and `@arcadekit/net/Transport`. Their reference pages moved with them, to `/reference/net/…`, and the old addresses lead nowhere.
- The key of the `Transport` service follows its entry: `"@arcadekit/net/Transport.Transport"`. `Relay.anyone` is `Symbol.for("@arcadekit/net/Relay/anyone")`.
