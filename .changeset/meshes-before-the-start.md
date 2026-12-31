---
"arcadekit": minor
---

A player who joins gets the meshes that handlers made ahead of the match, in packets of 16 KiB. Before, they were in the one packet that starts a match, so 50,000 triangles did not fit and nobody got in.

- The nearest meshes come first. The match goes on meanwhile, and the player has a place in it but is not in it until everything is there.
- While they come, `match.link` is `connecting` with `loading: { got, of }`, in bytes.
- A page that comes back into the same match gets only what it does not have from before.
- A machine that cannot get all of it is `refused` with the new reason `geometry`, and `detail` says why. A `switch` over the reasons needs a case for it.

The state itself is still one packet. In a game with `authority: "server"` the meshes come beside the match.

**Breaking:** peers speak wire version 22, so update pages and servers together.
