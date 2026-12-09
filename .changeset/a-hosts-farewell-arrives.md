---
"@arcadekit/net": patch
---

A room of a relay let go right after something was said sends all of it before its socket closes, so a host that leaves and lets its room go at once ends each peer with `Session.Dropped` on its farewell, instead of with `Session.AwayTooLong` its `awayFor` later. A peer of a host runs every turn its host sent before its farewell, and its tick fails with `Session.Dropped` only once it stands on the tick the farewell names, so after `leave` or `shut` every peer ends on the host's last tick, with its world. `Room.join` tries a name the relay says is taken again for a second as it comes in, so a room let go and joined again at once under its name comes in, where the relay refused it for good while it had not yet seen the old socket close; a name another peer holds is refused a second or so after it is asked, not at once.
