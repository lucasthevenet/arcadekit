---
"arcadekit": minor
---

`lobby.changes` hands a UI the lobby's room as a Stream: the room now, then the room each time what `members`, `settings`, `picks` or `waitingFor` says changes, until the game begins, or can't, when the Stream ends. Each room is a `Lobby.Room`, plain data. A reader that falls behind gets the room as it is last. Nothing breaks.
