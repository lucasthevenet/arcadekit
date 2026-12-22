---
"arcadekit": minor
---

A scene can schedule from `init`: the context it gets carries `after(key, ticks, message)`, so a node that must act on
its own first tick no longer needs a `step` guarded on the tick number. `Session.local`'s `frozen` is live, so a page
pauses and resumes its own session without replacing it. An HTML view reads `h.tick`, as a renderer view already did.
