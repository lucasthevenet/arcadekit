---
"arcadekit": minor
---

Add `Session.local` and `Session.online`: runnable sessions of the scene kernel, with rollback, replay and a transport host of their own.

`Session.local(logic, { seats, seed, frozen, props })` and `Session.online(logic, { room, seats, props })` declare a session; `Session.run(plan, options)` opens it headless. A running session holds the kernel timeline, the confirmed and predicted states, `tick`, `confirm`, `seat`, `send`, `checkpoint` and `recording`. The roster is part of each tick's input: `seat(count)` raises or lowers the seats and the change is dated to the tick it takes effect on, so a join or a leave is replicated like any other input. `Scene.local` and views follow in a later release, and a local tier will select these sessions as children.

`Multiplayer.sessionTimeline` is the rollback timeline behind them. It predicts a missing frame with `Actions.predict`, so a held value repeats and a press never does; it restores the checkpoint before the first corrected tick and re-runs the kernel tick from there; it fingerprints confirmed states at an interval and raises `Desync` when a peer reports a different one; and it hands every confirmed tick to one listener in order, which is the hook the local tier will use.

A policy that answers a confirmed event submits its result as a `Message.authority` through `Policy.onConfirmed`, and that message enters the next frame like a player's. The simulation therefore sees only inputs, the recording holds the result, and a replay never runs the policy. Only the session's authority may submit one.

`SessionHost.host` and `SessionHost.join` serve and join a session over any `Transport.Connection`, which a server, a room or a worker can provide, and `Transport.port` adapts a `MessagePort` for the worker case. `ServerHost`, `Rooms` and `WorkerHost` keep serving scenes on the old runtime unchanged.

Wire version 8 and replay format 9 are for kernel sessions only. A peer tells them apart by the `version` literal every packet carries: 7 is the old runtime's wire, 8 is a session's. A recording is read the same way, by its `format` field: `Replay.decodeSession` and `Replay.run` read a format 9 tape, while `Replay.decode`, `Replay.seek` and `Replay.branch` keep reading format 8. Both formats are additive, and a later release folds each into the one it sits beside.
