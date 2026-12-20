---
"arcadekit": minor
---

Define every child in `Scene.define({ children: ({ model, props }) => ... })`. Replace stack commands and transition shortcuts with messages that update the parent model. Bind shortcuts in profiles with `onPress` or `triggers`. Use `onEmit` on each child binding to handle its events in the parent.

Preserve a child by keeping its name, scene and key stable. Set `status` to `"paused"` to freeze local play or `"sleeping"` to hide it too. Change the key to restart. New siblings prepare together while the previous children remain available.

Create fresh saves and recordings. Single-scene checkpoints now include player slots.
