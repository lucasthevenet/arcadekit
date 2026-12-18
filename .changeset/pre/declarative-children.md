---
"arcadekit": minor
---

Define every child in `Scene.define({ children: ({ model, props }) => ... })`. Replace stack commands and transition shortcuts with actions that update the parent model. Bind shortcuts with `onPress` or `triggers`. The runtime resolves child handlers from the same declaration during restore.

Preserve a child by keeping its name, scene and key stable. Set `status` to `"paused"` to freeze local play or `"sleeping"` to hide it too. Change the key to restart. New siblings prepare together while the previous children remain available.

Create fresh composed saves and recordings. Composed checkpoints use format 3 and replays use format 4. Single-scene checkpoints keep their existing format.
