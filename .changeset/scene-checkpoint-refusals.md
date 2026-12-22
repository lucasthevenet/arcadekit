---
"arcadekit": patch
---

Every refused format 5 checkpoint is a `Session.InvalidCheckpoint`, whose `cause` says what was wrong. It now also refuses a duplicate player, a node under another key than its path says, a node mounted after the saved tick, and timers that are due, out of order or for a message the scene does not handle.

A caller without TypeScript gets an error by name for an unknown logic option, an unhandled or undeclared message, an undeclared event, a duplicate declaration and a handler that returns a Promise or an Effect.

`Story.model(scene)` and `session.send(player, scene, message)` find a child that was placed under a key when no key is given.
