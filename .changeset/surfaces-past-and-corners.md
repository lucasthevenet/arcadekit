---
"arcadekit": patch
---

Four fixes for pages whose nodes draw themselves:

- **The inspector shows an earlier tick there too.** While it holds a match at the tick you picked, the nodes that follow the match are drawn as the game was at that tick, and a node that was not there yet is not drawn. Before, only a view of `Canvas.node` and the like went back, and a surface went on showing the newest tick. A game node that has gone since then is not drawn, because what followed it is gone.
- **A surface has round corners when its CSS says so.** `border-radius` on `[data-arcadekit-surface]` cuts the picture as it cuts a canvas. Before, the corners stayed square unless you added `overflow` yourself.
- **`Node.Observed` keeps an Effect that answers with a branded string**, such as `Player.Id`. The types left it out before.
- **A node can be where another one is**, as in `Node2D.bind(Node2D.poseOf(raft))`. Before, the page stopped with "signals still answer each other".

The guides, the READMEs and the skill now draw with nodes. [Migration](https://arcadekit.dev/guides/migration/#from-canvasnode-to-nodes-that-draw) maps each part of a `Canvas.node`, `Pixi.node` or `Three.node` view to what a node does. Those views still work, but they are going away.
