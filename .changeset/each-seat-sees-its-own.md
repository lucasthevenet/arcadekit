---
"arcadekit": minor
---

In a game with `secrets: true`, each seat of a page sees what its player may know. Two people at one screen can play cards, each with their own hand in their half.

- A match is read as whoever asks may see it. In the branch of a seat that is the player of this seat. Elsewhere it is what all who sit there may know, so with one player it is all this player may know.
- This holds for `match.read`, `predicted`, `model` and `heard`, for `Node.follow`, for the views in `h.session`, and for signals, references, rays and contacts.
- A click in a view that is no player's belongs to the seat in whose branch the view is drawn.
- `Node.between` and `Node.confirmed` take a value that may be unknown.
- `Story.twins` tests that a game gives nothing away. It plays two matches that differ in what one player may not know, and gives the first thing by which this player can tell them apart.

A game without secrets works as before.
