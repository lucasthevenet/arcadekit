---
"arcadekit": minor
---

A peer can leave a session, and the others play on. `session.leave` makes the peer's messages up to its last tick and flags the last one, `Message`'s `last`, so what it issued since its previous message, such as the game's own action for leaving, applies on that tick on every peer, with it as `from`. A peer that has every message of one that left no longer waits for it on a later tick, waits for no hash of it, keeps nothing for it to hear, and lists it in `session.left`. Until now the peers were fixed, and one that left was waited for until `awayFor` ended the game for everyone.

`Transport.Connected`'s `leave` sends the last messages, then waits until every other peer has heard them, sending them again to a peer whose socket dropped, for as long as `awayFor`. It succeeds with whether every other peer heard them. A peer that left is never in `away`, and its socket closing fails no tick with `Transport.Left`. A peer that closes its tab without leaving is still waited for, and ends the game after `awayFor`.

**Breaking**

- A message's bytes change with its layout: a peer and a relay of an earlier arcadekit refuse a message of this one with `Message.Invalid`, `"not a message"`, and this one refuses theirs.
