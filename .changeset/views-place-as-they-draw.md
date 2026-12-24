---
"arcadekit": patch
---

A view inside a session now decides what to place on the same values it draws with.

- `h.tick` is the tick of the session in both cases. While the view was asked what to place, it used to be the tick of the page.
- `h.get` finds a local scene that a view above it placed, from the tick after that scene starts. It used to find nothing.
- `h.get` never finds the scene that asks. The only scene of its kind used to find itself while its view was asked what to place.
