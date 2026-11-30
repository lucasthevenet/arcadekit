---
"arcadekit": minor
---

A UI hears the events of a run through its bridge. `View.events(SomeEvent)` declares that the UI may hear an event of the game, and `ui.subscribe(View.events(SomeEvent), listener)` hands the listener each one once, in the frame after the tick that emitted it, however many ticks ran since the frame before. A rollback that runs the tick again doesn't hand it twice, and a tick given up before a frame drew it hands nothing. `View.plugin` hands the events over once each frame is drawn, with no system of its own, so the game lists none for them, and while nobody listens the frame reads none. A UI that published a view with a counter, or pushed from a frame system into a queue of its own, subscribes to the event instead.
