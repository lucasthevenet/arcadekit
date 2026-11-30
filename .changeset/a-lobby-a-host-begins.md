---
"arcadekit": minor
---

A lobby reads what arrives every 20 milliseconds from the moment it is joined until the game begins, whether or not anything waits on `lobby.start`, so `lobby.members`, `lobby.settings` and `lobby.waitingFor` say what it read last. `lobby.subscribe(listener)` calls the listener at once, then each time what one of them says changes, and returns a function that unsubscribes, so a page shows the lobby as it changes.

Nothing breaks: a lobby that a program waits on with `lobby.start` begins as it did.
