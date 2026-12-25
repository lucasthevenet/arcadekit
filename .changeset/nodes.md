---
"arcadekit": minor
"@arcadekit/pixi": minor
"@arcadekit/three": minor
"@arcadekit/vgpu": minor
"@arcadekit/rapier": minor
---

Add nodes, so that each thing in a larger game owns its behavior. A node is an Effect service with its own state, children, signals and timers, and a scene is a node that adds other nodes. `yield* Match` in a car finds the match the car is in, and a game in which something is missing does not compile. [The guide](https://arcadekit.dev/guides/nodes/) builds a small game.

`Node.simulation` runs a tree in any session. Saves, replays, rollback and online play need no code for it. `Node2D` and `Node3D` place nodes relative to the one above. `Body2D` and `Body3D` make a node a physics body or an area. `Canvas.node`, `Pixi.node`, `Three.node` and `Vgpu.node` say how a class of nodes looks, and `h.nodes` draws them.

A renderer of your own can say how it places nodes with `nodes` in `Renderer.define`.
