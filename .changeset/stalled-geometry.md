---
"arcadekit": patch
---

With `authority: "server"`, a page that cannot show anything before it has some geometry no longer waits for ever when that stops coming. After ten seconds its link is `refused` with the reason `geometry`, and after twenty the room gives the place to somebody else. It was like that only in other games.
