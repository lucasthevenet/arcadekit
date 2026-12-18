---
"arcadekit": minor
---

Separate reusable `Simulation` definitions from scoped `Session` executions. Move `fromScene`, `withPolicy`, `withPreparation` and `TickFailed` to `Simulation`. Use `Session.open` and `Session.restore` for manual drivers, `Session.start` for automatic ticks and `Session` for lifecycle errors. Direct scene shorthand preserves required props. Prepared scenes need a definition with initialization data.

Define the application and its children with `Scene.define(spec).logic(program)`. Move action validation and model changes to `update`. Return a model directly or chain `$.set`, `$.evolve`, `$.emit` and `$.run`. Return `$.reject` for typed refusals. Replace flat routes with parent-owned child trees and `onEmit` handlers. Scene instances now own commands and keyed subscriptions.

Bind local children once through `children` on the scene contract. Request a scoped session with `arena.join(effect)`, `arena.cancelJoin()` or `arena.leave()`. A pending join keeps the current instance playable. Bindings reconcile by name, scene and key and supply their own local recovery on restore.

Replace inline views with `Browser.scene(logic).make({ view })`. Place bound children with `h.children` and draw committed states with `h.viewport`. Pass a completed screen to `BrowserHost.run`, or use `BrowserHost.attach` on a longer-lived session. `Game.play(view, acquire)` handles one run. `Game.viewport(view)` mounts a persistent view. Its `show` method prepares a replacement while the current session stays playable. Failure and interruption release the candidate. Successful replacement closes the owned session. `BrowserHost.view` renders managed sessions and switches input at a frame boundary.

Declare discrete requests with `Action.player` and include them once in the scene's actions. The update receives the sender in `player.slot`. Keep trusted requests on `Action.make`. Send a request with `session.player.send(action)` and wait on the returned ticket's `awaitConfirmed` for that action's typed acceptance or rejection. Expiration and closing the session fail the wait.

Remove command schemas and intent mappings from multiplayer rules. Use `controls` for sampled input and `predict` for missing samples. The client host measures prediction lead up to `maxPrediction`. For manual peers, obtain a fresh player snapshot from `host.snapshot(player)` on each join. Use `host.snapshot()` for a spectator. A reconnect invalidates the previous seat's input generation, including late packets.

Define multiplayer capacity with `maxPlayers`. Supply `players` at server startup or use `Multiplayer.bind` for manual peers, rooms and projections. `ClientHost.join` takes a reservation with `match`, `players`, `player` and a scoped `connect` Effect. Match the authority's prediction ceiling. Read confirmed state through `read` and `changes`, and use `prediction` for network observations.

This alpha requires wire version 4, composed checkpoint format 3 and replay format 4. Upgrade all peers together and create fresh saves and recordings. Hosted children restore through local recovery bindings without reconnecting.
