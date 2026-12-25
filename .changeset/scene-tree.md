---
"arcadekit": minor
"@arcadekit/pixi": minor
"@arcadekit/three": minor
"@arcadekit/vgpu": minor
"@arcadekit/rapier": minor
---

Replace the scene runtime with one tree of scenes. Every game needs edits. [The upgrade guide](https://arcadekit.dev/guides/migration/) lists each old name beside its replacement.

Saves, recordings and packets from earlier versions are refused. Checkpoints use format 5, recordings use format 10 and peers speak wire version 10. Upgrade all peers together.

**Scenes.** Declare a scene as `Scene.simulation` when every machine must agree on it and as `Scene.local` when one machine owns it. A local scene selects a simulation with `Session.local`, `Session.online` or `Session.replica`. The logic's `children` chooses which scenes exist. A scene lists others in `uses` to read what they share, send them messages and hear what they emit. A tree that lacks a scene somebody uses does not type check. `invariants` and `shares` belong to the contract.

**Input.** Declare what a player can do beside the scene that handles it, as named actions with `Input.actions`. A scene that lists an action in `captures` keeps it inside its own subtree, so a menu blocks the game below it without focus code. `Input.Bindings` holds the bindings of every seat, listens for a new key and can store them.

**Views.** Draw every scene with `Browser.scene`, `Canvas.scene` or a renderer package, and run the page with `Browser.run`. `Browser.game` turns one simulation into a page. A view adds local scenes of its own with `h.place` and reads the state of a match from `h.links`.

**Sessions.** Run a simulation without a page through `Session.run`. Host a match with `SessionHost.host`, seat members with `admit` and join with `SessionHost.join`. A local scene saves a session with `$.checkpoint` and resumes it with `resume`. `Replay.run` checks, seeks and plays a recording.

**Tools.** `Story.simulate`, `Story.scene` and `Story.run` drive one scene, a scene with stubs or a whole page. `Inspector.mount` shows the whole tree, its worlds and its history.

Remove `BrowserHost`, `BrowserInput`, `Game`, `Roster`, `Multiplayer`, `ServerHost`, `ClientHost`, `WorkerHost`, `Select`, `Ui` and `Presentation`, and the imports `arcadekit/client`, `arcadekit/multiplayer`, `arcadekit/worker` and `arcadekit/ui`.
