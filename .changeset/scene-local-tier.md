---
"arcadekit": minor
---

Add `Scene.local`, views and the hosts that run them: one tree where a local tier holds the sessions it opens, and a view draws each node.

`Scene.local({ name, model, props, messages, events, input, captures, key, shares })` declares a scene of the local tier. It runs on one machine, is never checkpointed and never replicated, and may start Effects with `$.run`. It can read the simulation, select a session as a child with `Session.local`, and keep its own children by key. `owner: "shared"` makes a scene answer every seat, whoever opened it; a scene keyed by `Player.Id` answers that player only. A host ticks the local tree around the session it holds: devices are sampled through each seat's bindings, raw frames are routed over the local tree, the sessions advance, the local scenes run with every event the session has just confirmed in their first round, and the commit evaluates the tree root-down.

`Screen.scene(logic).make({ view })` gives a scene its view, and `Screen.run(view, element)` mounts a tree in the browser over `effect/ui`. A view reads `h.children.<slot>` for the children its logic selected, `h.place` for a local child of its own, `h.get` and `h.all` for the scenes it uses, and `h.seats` for the seats it serves. Placed children are evaluated in the commit, so a view sees its ancestors and earlier siblings while the tree is built. A `captures: "all"` scene makes every view outside it inert: those views still draw, and the messages they send are dropped. `Story.run(view)` runs the same tree headless: it evaluates every view and places their children without painting, and `story.tap(seat, source)` drives a physical button.

`Actions.Bindings` is a built-in local scene that holds each seat's bindings. `Actions.Listen` starts a rebinding handshake: the seat's input is muted, the next physical button it presses becomes its binding, and `Actions.ResetBindings` restores the defaults. `Actions.layerBindings({ key })` keeps them in an Effect `KeyValueStore`, and `Actions.sourceLabel` renders a source for a settings screen. A binding may now name a `seat`, so one seat is rebound without touching another.

`Screen.run` steps at a fixed rate, 60 per second unless `clock` says otherwise, and stops while the page is hidden. An Effect a scene starts lives as long as the tree, and its result reaches only the life of the scene that started it. A local tree cannot host a `Session.online` yet: it refuses one with an error that points to `SessionHost`.

The old browser host, presentation and inspector are unchanged and keep serving the scenes they already serve. `Browser.run` and `Presentation` are the old path; `Screen.run` is the new one, over the kernel's own tree.
