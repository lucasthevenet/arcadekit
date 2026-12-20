---
"arcadekit": minor
---

Define hosted children with `Scene.hosted` in `Scene.define({ mounts: ({ model, props }) => ... })`. Replace stack commands and transition shortcuts with messages that update the parent model. Bind shortcuts in profiles with `onPress` or `triggers`. On a child binding, `onEmit` takes an event callback or one handler per tag. Return a parent message for `update` or `undefined` to ignore the event. Include any needed child data in the event payload.

Preserve a child by keeping its name, scene and key stable. Set `status` to `"paused"` to freeze local play or `"sleeping"` to hide it too. Change the key to restart. New siblings prepare together while the previous children remain available.

Create fresh saves and recordings. Single-scene checkpoints now include player slots.
