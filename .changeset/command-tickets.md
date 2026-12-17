---
"arcadekit": minor
---

Separate reusable `Simulation` definitions from scoped `Session` executions. Move `fromScene`, `make`, `withPolicy`, `withPreparation` and `TickFailed` to `Simulation`. Use `Session.open` and `Session.restore` for manual drivers, `Session.start` for automatic ticks and `Session` for lifecycle errors. Direct scene shorthand preserves required props. Prepared scenes need a definition with initialization data.

Run the application as an Effect. `Game.play(view, acquire)` handles one run. `Game.viewport(view)` mounts a persistent view. Its `show` method prepares a replacement while the current session stays playable. Failure and interruption release the candidate. Successful replacement closes the owned session. `BrowserHost.view` renders managed sessions and switches input at a frame boundary.

Declare discrete requests with `Action.player` and include them once in the scene's actions. The decision receives the sender in `player.slot`. Keep trusted requests on `Action.make`. Send a request with `session.player.send(action)` and wait on the returned ticket's `awaitConfirmed` for that action's typed acceptance or rejection. Expiration and closing the session fail the wait.

Remove command schemas and intent mappings from multiplayer rules. Use `controls` for sampled input and `predict` for missing samples. The client host measures prediction lead up to `maxPrediction`. For manual peers, obtain a fresh player snapshot from `host.snapshot(player)` on each join. Use `host.snapshot()` for a spectator. A reconnect invalidates the previous seat's input generation, including late packets.

Define multiplayer capacity with `maxPlayers`. Supply `players` at server startup or use `Multiplayer.bind` for manual peers, rooms and projections. `ClientHost.join` takes a reservation with `match`, `players`, `player` and a scoped `connect` Effect. Match the authority's prediction ceiling. Read confirmed state through `read` and `changes`, and use `prediction` for network observations.

This alpha requires wire version 4 and replay format 2. Upgrade all peers together and record new replays with sender information.
