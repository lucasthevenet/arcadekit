---
"arcadekit": minor
---

Select children with `Scene.child` in `Scene.define({ children: ({ model, props }) => ... })`. Replace stack commands and transition shortcuts with messages that update the parent model. Bind shortcuts in profiles with `onPress` or `triggers`. Use the same selector for conditional children and keyed groups. A session manages effects for each instance at commit. In rollback the authority runs them on confirmation. On a child binding, `onEmit` takes an event callback or one handler per tag. Return a parent message for `update` or `undefined` to ignore the event. Include any needed child data in the event payload.

Preserve a child by keeping its name, scene and key stable. Set `status` to `"paused"` to freeze local play or `"sleeping"` to hide it too. Change the key to restart. New siblings prepare together while the previous children remain available.

Create fresh saves and recordings. Single-scene checkpoints now include player slots.
