---
"arcadekit": minor
---

A 2D body can have any outline. `Shape.polygon` takes its points, in either direction, and it may have notches. So a slope, a row of hills or an L is one body, and nothing catches on a seam in such ground. Areas, `slide` and the queries take a polygon too.

```ts
const slope = Body.fixed({ shape: Shape.polygon([{ x: 0, y: 0 }, { x: 6, y: 0 }, { x: 6, y: 2 }]) })
```

An outline has 3 to 1,024 points and may not cross or touch itself. The error names the points that are wrong. A polygon with notches is cut into convex pieces, and each costs about as much as a box.

`Shape.Shape` of `arcadekit/physics/2d` has a new kind, `"polygon"`. A `switch` over every kind, such as in a solver or a view of your own, needs a case for it. Old saves load.
