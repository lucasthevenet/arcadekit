---
"arcadekit": minor
---

A UI hears the events of a run through its bridge. `ui.events(SomeEvent)` is a Stream that hands each event of the kind once, in the frame after the tick that emitted it, however many ticks ran since the frame before, oldest first. A Stream started between two frames hears the ticks since the frame before, and never an earlier frame's events. A rollback that runs the tick again doesn't hand it twice, and a tick given up before a frame drew it hands nothing. `View.plugin` hands the events over once each frame is drawn, after the views are published, with no system of its own, so the game lists none for them, and while no Stream reads an event the frame reads none of it. A UI that published a view with a counter, or pushed from a frame system into a queue of its own, reads the event's Stream instead.
