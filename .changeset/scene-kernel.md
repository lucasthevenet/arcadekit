---
"arcadekit": minor
---

Add `Scene.simulation`: the replicated tier of the scene kernel, with one tree, contracts as addresses and ordered rounds within a tick.

`Scene.simulation({ name, key, props, model, messages, events, input, captures, shares })` declares a contract that other modules import, and `contract.logic({ uses, children, init, update, press, on, step })` implements it. A contract is the address: `$.get(Course)` reads what a scene in `uses` shares as of the round's start, `$.all(Boat)` gives every member of a collection except the reader, `$.send(Course, message)` delivers in the next round of the same tick, and `$.emit` raises an event that ancestors handle through `on`. Scope is the tree: a dependency is answered by the reader's own children, then by each ancestor's children nearest-first, so nothing is wired. `Scene.optional` marks a dependency that may be missing, `Scene.child` selects children from the model on every commit, and a logic whose dependencies nobody provides does not compile.

Input is routed, not focused. `captures` keeps actions inside a subtree, which is what a modal is, and a scene keyed by `Player.Id` belongs to that player and hears only them. When one physical button drives several actions, the front captor that receives one of them takes the press and the rest of the group is blocked until release.

`Story.simulate(logic, { roster, props })` runs a whole tree headless and `Story.scene(logic, { stubs })` runs one scene with `Story.stub` standing in for what its ancestors would provide. Both give virtual input (`hold`, `press`, `submit`), a read of any node (`model`, `input`), the events and frames of every tick, and `checkpoint`/`restore` over the new checkpoint format, which stores one flat node list and derives the tree again from each model's `children`.

`examples/harbor` is a small replicated boat race on these names. `Scene.define` and the runtime behind it are unchanged and now deprecated; the local tier, views and sessions follow in later releases.
