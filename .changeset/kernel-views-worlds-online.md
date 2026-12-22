---
"arcadekit": minor
---

Give the scene tree an ECS world, renderer views, online sessions and bounded memory, so a game can be written on `Scene.simulation` and `Scene.local` without reaching back into the old runtime.

**ECS worlds.** A `Scene.simulation` may declare `world: World.define({...})`. The world belongs to that scene: `init` fills it through `$.world`, every other handler reads it through `$.world` and edits it with `$.write(world => void ...)` once the transition is the one the handler keeps. Its systems run in round 0, the `input`…`intent` phases before the tick's confirmed facts, timers and player messages and the rest after the presses and the step. The world is saved in the node's checkpoint, restored, rolled back and fingerprinted with it, and `shares` still projects only the model and props. A system declares its per-player controls with `actions` and reads each station through `input.seats`, which replaces `inputOf`. `@arcadekit/rapier` plans work unchanged.

**Renderer views.** `Canvas.scene`, `Three.configure(...).scene`, `Pixi` and `VGPU` now accept a kernel logic and return a panel: `make({ size, crossfadeMs, view })`. A panel with a `size` mounts its own canvas and can be placed in an HTML view with `h.viewport(panel, { label })`; one without is drawn inside another panel of the same renderer through `h.children` or `h.place`. The view helper carries `h.key`, `h.props`, `h.tick`, `h.size`, `h.seats`, `h.input`, `h.get`, `h.all`, `h.world`, `h.children`, `h.place`, `h.alpha` and `h.lerp`, which reads a number between the previous commit and this one so a 60 Hz simulation draws smoothly at any display rate. `Screen.run` paints every mounted surface once per animation frame and ends the run if a view throws.

**Online sessions.** A local tree with a `Session.online` child joins a room through the new `Session.Transport` service instead of throwing. `Transport.join(room, { seats })` answers with the link and the roster member this machine plays; the tree then predicts, rolls back and hears each confirmed event once, over `SessionHost`'s wire. A view reads `h.links.<name>` for `{ room, status, member, reason }`, where `status` is `connecting`, `live`, `lost` or `desynced`; while a room has not answered, and after a link ends, the session's subtree is not mounted.

**Pointer and wheel controls.** `Actions.press({ device, button })` is a click, pen tap or finger, and `Actions.wheel("x" | "y")` is a scroll axis in notches, which together replace `Input.mouse`, `Input.touch` and `Input.wheel`.

**Bounded memory.** `Running.drain()` hands out each confirmed fact once, so nothing accumulates for the life of a session. A timeline keeps the last `retain` confirmed ticks and fingerprints (600 by default) and answers `Timeline.inputAt(tick)` instead of an index into a list that grows forever.

`design/rendering-api/MIGRATION.md` maps every old construct to its new form, with the pilots as worked references and a list of what a kernel scene still cannot express.
