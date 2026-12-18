# arcadekit

## 1.0.0-alpha.3

### Minor Changes

- 2bbe38c: Pass compiled scenes directly to `Session.open` and `Session.restore` for manual drivers or `Session.start` for automatic ticks. Use `Session` for lifecycle errors and `Session.TickFailed` for tick errors.
  
  Define the application and its children with `Scene.define(spec).logic(program)`. Move action validation and model changes to `update`. Return a model directly or chain `$.set`, `$.evolve`, `$.emit` and `$.run`. Return `$.reject` for typed refusals. Replace flat routes with parent-owned child trees and `onEmit` handlers. Scene instances now own commands and keyed subscriptions.
  
  Bind local children once through `children` on the scene contract. Request a scoped session with `arena.join(effect)`, `arena.cancelJoin()` or `arena.leave()`. A pending join keeps the current instance playable. Bindings reconcile by name, scene and key and supply their own local recovery on restore.
  
  Replace inline views with `Browser.scene(logic).make({ view })`. Place bound children with `h.children` and draw committed states with `h.viewport`. Pass a completed screen to `BrowserHost.run`, or use `BrowserHost.attach` on a longer-lived session. `Game.play(view, acquire)` handles one run. `Game.viewport(view)` mounts a persistent view. Its `show` method prepares a replacement while the current session stays playable. Failure and interruption release the candidate. Successful replacement closes the owned session. `BrowserHost.view` renders managed sessions and switches input at a frame boundary.
  
  Declare discrete requests with `Action.player` and include them once in the scene's actions. The update receives the sender in `player.slot`. Keep trusted requests on `Action.make`. Send a request with `session.player.send(action)` and wait on the returned ticket's `awaitConfirmed` for that action's typed acceptance or rejection. Expiration and closing the session fail the wait.
  
  Remove command schemas and intent mappings from multiplayer rules. Use `controls` for sampled input and `predict` for missing samples. The client host measures prediction lead up to `maxPrediction`. For manual peers, obtain a fresh player snapshot from `host.snapshot(player)` on each join. Use `host.snapshot()` for a spectator. A reconnect invalidates the previous seat's input generation, including late packets.
  
  Define multiplayer capacity with `maxPlayers`. Supply `players` at server startup or use `Multiplayer.bind` for manual peers, rooms and projections. `ClientHost.join` takes a reservation with `match`, `players`, `player` and a scoped `connect` Effect. Match the authority's prediction ceiling. Read confirmed state through `read` and `changes`, and use `prediction` for network observations.
  
  This alpha requires wire version 4, composed checkpoint format 3 and replay format 4. Upgrade all peers together and create fresh saves and recordings. Hosted children restore through local recovery bindings without reconnecting.
- 6c63e02: Define every child in `Scene.define({ children: ({ model, props }) => ... })`. Replace stack commands and transition shortcuts with actions that update the parent model. Bind shortcuts with `onPress` or `triggers`. The runtime resolves child handlers from the same declaration during restore.
  
  Preserve a child by keeping its name, scene and key stable. Set `status` to `"paused"` to freeze local play or `"sleeping"` to hide it too. Change the key to restart. New siblings prepare together while the previous children remain available.
  
  Create fresh composed saves and recordings. Composed checkpoints use format 3 and replays use format 4. Single-scene checkpoints keep their existing format.
- 80bec34: Compose renderer screens and Effect UI in one browser scene. Use `h.viewport(Board)` for the current scene and `h.children.arena(Track)` for a bound child. Add a second camera with `{ input: false }`. The browser host draws all mounted views from the same session.
  
  Replace `h.viewport(draw, options)` with a screen built by `Canvas.scene(logic).make`. Put controls on the screen and use `h.paint(key, draw)` inside its view for immediate 2D drawing. Run the browser scene against a container with `BrowserHost.run` or `BrowserHost.mountEffect`. A failed embedded renderer reports `Browser.ViewportError`.
- a186079: Use compiled scene logic directly for local sessions, replay, multiplayer and rendering. Remove the `Simulation` namespace. Install policies and loaders with `Scene.withPolicy` and `Scene.withPreparation`. Supply fixtures with `Scene.withPrepared`.
  
  Replace renderer `game` builders and per-name `views` maps with `scene(root).make({ size, view })`. Use `view(h, model)` on every renderer. Read `h.props`, `h.lerp` and `h.assets` from the helper. Return a mix of native drawing nodes, `h.children` placements and `null` in paint order. Select a view from the model or child status without restarting the instance. Vgpu retains its native `h.draw(key, options, bindings, call)` command.

## 1.0.0-alpha.2

### Patch Changes

- 31fe58b: Ship an Arcadekit skill for coding agents with the core package. Read `node_modules/arcadekit/skills/arcadekit/SKILL.md` for task-specific guides on modeling, testing, rendering and extending a game.
- 293f554: Match the inspector to the documentation with a lavender accent, the Arcadekit pixel logo and bundled fonts that work offline. Choose a screen corner from a 2×2 picker using the mouse, touch or arrow keys.
  
  Fix missed clicks when switching Profile views or toggling collisions while the game is running.

## 1.0.0-alpha.1

### Major Changes

- 54ba905: Rebuild Arcadekit on Effect 4 with typed scenes, deterministic simulation and replay. Canvas ships with `arcadekit`. Install the matching version of `@arcadekit/pixi`, `@arcadekit/three` or `@arcadekit/vgpu` to use another renderer. Games using the 0.7 API need to migrate. Start with the [Gem Run tutorial](https://arcadekit.dev/start/).
- 4401044: Move the Rapier solvers to `@arcadekit/rapier`. Import `Rapier2D` from `@arcadekit/rapier/2d` or `Rapier3D` from `@arcadekit/rapier/3d`. Install the matching `@dimforge/rapier2d-compat@0.21.0` or `@dimforge/rapier3d-compat@0.21.0` peer.
  
  Update body, shape, joint and engine service imports to use `arcadekit/physics/2d` or `arcadekit/physics/3d`.
  
  Import `freeze` from `arcadekit/Utils` to recursively freeze scene data in place.
