---
"arcadekit": minor
---

A co-op game can go on while one player shows another tab. `Browser.runMain` and `Browser.layer` take `whenHidden: "play"`, and a session in a hidden page then keeps ticking, sending and receiving, where it paused before and every other peer waited for it. While the page is hidden, a worker's timer calls the frame loop 60 times a second, and Effect's scheduler runs what it queues in tasks that a `MessageChannel` posts, since a hidden page slows `setTimeout` to once a second. While it is shown, the loop follows the page's repaints, as before. `whenHidden: "pause"`, the default, pauses as before, so nothing changes for a page that doesn't ask.
