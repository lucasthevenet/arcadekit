---
"arcadekit": minor
---

`Story.world(contract, key?)` reads the committed ECS world of a node, on both the headless
simulation cursor and the whole-tree `Local` cursor, and answers `undefined` for a node that
is not in the tree or declared no world. Without it a headless test could only reach a world
through whatever the scene chose to put in its model, which is what the old
`scene.initial({}).world` gave callers directly.
