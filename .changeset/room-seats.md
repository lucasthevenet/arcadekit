---
"arcadekit": minor
---

Let a room seat the members of a kernel session, and tell a view inside a match which member this machine plays.

`SessionHost.host(...).admit(options?)` hands out a `Seat`: it holds one member of the match for as long as its scope lives, and `Seat.serve(connection)` attaches an authenticated link to it. The member outlives the link, so a peer that drops reconnects by serving a new one, and nobody else may take the member meanwhile. A caller that names no member takes the lowest free member of the match, or, while `maxPlayers` leaves room, a new one; a caller that asks for a member that is taken, for one the match has no room for, or that fails the `when` check of the confirmed state is refused with `SeatRejected`. The members the session was opened with are the match's own and stay in its roster whoever holds them; a member admitted beyond them joins the roster from the next tick and leaves it when its seat closes, which is how a match grows and shrinks around the same authority. A match may open with `seats: 0` and wait for its first member. What a peer sent ahead of the match goes when its link does, and a member handed out again starts with a scene of its own, so nobody inherits the input or the state of the player before them. `host.members` reports each member with whether a link is speaking for it and whether a seat holds it.

`SessionHost.pace(host)` runs the authority's own clock at `host.rate` until the scope closes, which is what a standalone server needs; a tick it is late for is dropped rather than caught up.

`h.seats` in a view inside an online session is now this machine's own station and the member the room gave it, instead of the whole roster, which is what its documentation always said: a room gives one machine one member, whoever else is in the match. A spectator has no station. Views inside a local session are unchanged, where the stations and the roster are the same list.

A client refuses a start packet that names another match, where it used to fail on the first commit.
