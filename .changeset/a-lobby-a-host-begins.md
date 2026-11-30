---
"arcadekit": minor
---

A lobby takes a range of players, and any of its peers can begin the game with whoever is there. `Lobby.join({ players: { min: 2, max: 4 } })` begins once each peer in the lobby is ready for the same settings, with two to four of them, and `lobby.begin()` begins it at once with the peers in the lobby, ready or not: every other peer's `lobby.start` succeeds with the same players, seed, settings and picks. `lobby.begin()` fails with `Lobby.Refused`, caught by its tag, `"LobbyRefused"`, when the lobby holds too few or too many peers, nobody has set the game's settings, or a peer hasn't picked.

Each peer picks its own, such as its hero, beside the settings every peer shares. `Lobby.join({ pick: Schema })` takes the schema of a pick, `lobby.pick(value)` makes this peer's, `lobby.picks` maps each peer in the lobby to what it picked, and `start.picks` maps each player to its pick, the same on every peer and in the seed.

A lobby reads what arrives every 20 milliseconds from the moment it is joined until the game begins, whether or not anything waits on `lobby.start`, so `lobby.members`, `lobby.settings`, `lobby.picks` and `lobby.waitingFor` say what it read last. `lobby.subscribe(listener)` calls the listener at once, then each time what one of them says changes, and returns a function that unsubscribes, so a page shows the lobby as it changes.

What breaks:

- `lobby.players` is `{ min, max }`, where it was the number given. A number given for `players` is both.
- A lobby's start has `picks` beside `settings`, and its seed hashes them too.
- A peer says each player's pick when it says it is ready, so a peer of an earlier arcadekit and one of this one never begin a game together.
