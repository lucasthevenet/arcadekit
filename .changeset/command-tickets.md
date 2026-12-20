---
"arcadekit": minor
---

Pass compiled scenes directly to `Session.open` and `Session.restore` for manual drivers or `Session.start` for automatic ticks. Use `Session` for lifecycle errors and `Session.TickFailed` for tick errors.

Define the application and its children with `Scene.define(spec).logic(program)`. Handle incoming messages in `update`. Return a model directly or chain `$.set`, `$.evolve`, `$.emit` and `$.run`. Report gameplay outcomes through declared events. Replace flat routes with parent-owned child trees and listen for child events with `Scene.child`'s `onEmit` option. Scene instances now own commands and keyed subscriptions.

Bind local children once through `children` on the scene contract. Request a scoped session with `arena.join(effect)`, `arena.cancelJoin()` or `arena.leave()`. A pending join keeps the current instance playable. Bindings reconcile by name, scene and key and supply their own local recovery on restore.

Replace inline views with `Browser.scene(logic).make({ view })`. Place bound children with `h.children` and draw committed states with `h.viewport`. Pass a completed screen to `BrowserHost.run`, or use `BrowserHost.attach` on a longer-lived session. `Game.play(view, acquire)` handles one run. `Game.viewport(view)` mounts a persistent view. Its `show` method prepares a replacement while the current session stays playable. Failure and interruption release the candidate. Successful replacement closes the owned session. `BrowserHost.view` renders managed sessions and switches input at a frame boundary.

Declare discrete requests with `Message.player` and include them once in the scene or player messages. The update receives the sender in `player.slot`. Keep trusted requests on `Message.make`. Send a request with `session.player.send(message)` and wait on the returned ticket's `awaitConfirmed` to learn when the inputs were processed. Expiration and closing the session fail the wait.

Remove command schemas and intent mappings from multiplayer rules. Define one input layout on the scene or player and use `predict` for missing samples. The client host measures prediction lead up to `maxPrediction`. For manual peers, obtain a fresh player snapshot from `host.snapshot(player)` on each join. Use `host.snapshot()` for a spectator. A reconnect invalidates the previous seat's input generation, including late packets.

Define multiplayer capacity with `maxPlayers`. Supply `players` at server startup or use `Multiplayer.bind` for manual peers, rooms and projections. `ClientHost.join` takes a reservation with `match`, `players`, `player` and a scoped `connect` Effect. Match the authority's prediction ceiling. Read confirmed state through `read` and `changes`, and use `prediction` for network observations.

This alpha requires wire version 7, worker protocol 3, composed checkpoint format 4 and replay format 8. Upgrade all peers together and create fresh saves and recordings. Hosted children restore through local recovery bindings without reconnecting.
