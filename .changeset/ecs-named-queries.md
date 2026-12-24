---
"arcadekit": minor
---

An ECS system can visit several queries in one pass. Name them in `queries` on `System.define`, for example `queries: { shots, targets }`, and find their rows under the same names in the handler.

- A field written through one query has its new value in the others at once, so a second shot finds the health that the first one left.
- What any of the queries writes counts when writers in a phase need an order.
- Name a query twice to visit the pairs of its rows.
