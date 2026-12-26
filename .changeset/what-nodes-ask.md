---
"arcadekit": minor
---

Nodes that draw themselves can ask for all that a view of `Canvas.node` or `Three.node` is given:

| In a view | In a node |
| --- | --- |
| `h.lerp(match, …)`, `h.between(match, …)` | `Node.between(match.predicted(…))`, which blends now |
| `h.pose` | `Node2D.pose`, `Node3D.pose` |
| `h.poseOf(ref)` | `Node2D.poseOf(ref)`, `Node3D.poseOf(ref)` |
| `h.confirmed(flag => flag.owner)` | `Node.confirmed(flag.owner)` |
| `h.size`, `h.cost`, `h.gpuCost` | `Browser.screen` |
| `assets` that hold back the first picture | `until`, as in `Browser.surface(Page, { size, until: page => page.ready })` |

`Browser.game` takes a class of nodes that follows the root of the game, and shows it on a surface:

```ts
Browser.game(Game, BoxView, { size: [320, 180] })
```

- **`Node2D.pose` and `Node3D.pose` on a page are where the node is drawn**, between two ticks, with the game node that it follows. Before, they left that out, so in a node that follows another one they were `0, 0`. In a `Draw2D.layer` or `Draw3D.layer` they start at the origin of that layer.
- **`poseOf` works in a game as well**, such as for a missile that looks for its target.
