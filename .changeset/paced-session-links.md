---
"arcadekit": minor
---

Give a tree's online sessions a paced client, a bounded authority and a link that lives exactly as long as the node that asked for it.

`SessionHost.join(...).advance(frame)` replaces `tick` plus `settle` for a client that runs on a tree's clock. It takes 0, 1 or 2 ticks of the session per tick of the tree to hold the lead its round trip measures, bounded by `maxPrediction` (12 by default), which is what `ClientHost.advance` did for the old runtime. A tick it skips folds its frame into the next one it takes, so a press is never lost, and a tick it doubles sends `Actions.predict` of that frame, so a press is never repeated. `Actions.merge` folds two samples into one frame.

`SessionHost.host(..., { confirmationDelay })` holds a tick open for a missing member and then confirms it anyway, half the prediction window by default, so one stalled peer no longer freezes the match. A member with no live connection is submitted as neutral instead of predicted, a peer whose link breaks is taken out of the broadcast rather than ending the match for everyone, and the authority takes every frame that has arrived before it plans a tick. `host.peers` now reports `live`.

A session's start packet carries the authority's seconds a tick, and a peer whose clock disagrees is refused at the handshake: two rates are two simulations, and no fingerprint would ever match again.

In the local tier, each join owns its own scope. Deselecting a `Session.online` child, losing its link, a desync or closing the tree closes that scope and nothing else, which is what leaves the room; before this a link stayed open until the whole application closed. A join belongs to one life of its node, so a child deselected and selected again while the room is still thinking joins once, and a stale join can never install itself over the newer one. What a session confirmed before it broke still reaches the tree.

A page that is hidden stops ticking its tree while its room goes on. After half a second the link follows the room by itself with nothing held down, so the match survives a hidden tab and is current when the player returns. A peer that sends a packet the host cannot read is dropped alone, and a frame for a tick no honest peer could have reached is not stored.
