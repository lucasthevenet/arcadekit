---
"@arcadekit/net": patch
---

A peer whose host leaves or closes as the peer comes in now ends, instead of waiting for ever. When its host leaves, its join fails with `Session.Dropped` on the host's farewell once a piece of its save has come, wherever the farewell falls among the pieces, or on the host's answer to its next ask when no piece came. When its host closes, its join or its tick fails with `Session.AwayTooLong` within its `awayFor`: a peer that has all its save as the channel says its host went waits for the host to come back before it says it has the save. Before, a join took the host's farewell for another peer's and dropped it, and one whose host went from the channel with its last piece came in and never counted that host away.

A host that left and stays on its channel tells each peer that speaks to it that it no longer counts it, once a second at most, under the ask the peer's word names. Before, it said so once, to the peers it had then, and nothing after.
