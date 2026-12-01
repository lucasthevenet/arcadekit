---
"arcadekit": minor
---

`yield* Commands.flush` applies the commands a system has queued so far, between two of its loops, so that it reads back what it spawned: a boss's summons enter the enemies' index in the system that called them, and a stage's start places what follows clear of what it has just placed. It applies them as the end of the system does, with what a component requires, what a despawn takes through a relation, and each change logged once for the change queries. `world.placed` returns a spawned entity from the flush on. A plugin's setup and a state's hook flush the same way. A flush dies inside a loop over a view and in an action's handler, whose commands a refusal discards. A game that flushes replays, rewinds and loads as any other, and hashes as one that doesn't when the system does the same either way.

Nothing breaks: a system that doesn't flush runs as it did.
