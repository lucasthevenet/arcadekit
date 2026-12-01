---
"arcadekit": minor
---

Each player's controls are their own. `Input.Report` sets the state of the player who issued it, its `from`, so in a session each peer's keys move that peer's controls and no other's. A tick reads one player's with `Input.Read(control, player)`, and `Input.Players` lists everyone who has reported, the app's own first, then the others in order of name, so each hero follows its own player's stick on every peer. A frame system reads this machine's player's when it names none. A game of one player reads and hashes as it did.

**Breaking**

- In a session, a tick that reads a control, `Input.Keyboard`, `Input.Pointer` or `Input.Gamepads` without naming a player reads none of the peers' state, where it read every peer's mixed in one. It names the player: `Input.Read(Move, player)`. A frame system reads this machine's player's.
- A session's input is kept in the world as `arcadekit/Input.Players`, so a recording of a session made before drifts when it is replayed.
- An app given `Input.Report` with a `from`, as by `app.enqueueByName(name, payload, "grace")`, keeps it as that player's, apart from the app's own.
