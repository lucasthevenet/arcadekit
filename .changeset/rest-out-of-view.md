---
"arcadekit": minor
"@arcadekit/three": minor
---

What nobody sees costs less. Shapes whose place and size are plain numbers, animations and particles rest by themselves while no camera shows them, and come back as if they had never rested. For text, what you paint by hand and sizes that are bound, `Draw2D.reach(40)` and `Draw3D.reach(2)` say how far a node draws. They give whether it was in the last picture.

`Spatial2D.awakeNear` and `Spatial3D.awakeNear` are for the nodes of a game. They say how often one has a turn, by how near a member of a class is:

```ts
// Up to 200 a turn in each tick, up to 400 in each fourth, and further away none.
yield* Spatial2D.awakeNear(Hero, [{ within: 200 }, { within: 400, every: 4 }])
```

The time between two turns is made up, and bodies move in each tick. `Node.delta` is 0 in a handler between two turns.

To migrate:

- A test that looks for a shape outside of the picture does not find it any more. `story.paint(view, { size: [0, 0] })` still gives all of them when there is no camera.
- The `optics` of a camera of your own need `sees(view)`, which says whether some of a circle or ball can be in that view.
- A checkpoint of a game with `Node.timeScale` from an earlier version does not load, because a clock has more fields.
