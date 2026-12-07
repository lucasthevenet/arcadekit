---
"@arcadekit/net": patch
---

A room of `@arcadekit/net/Relay/Cloudflare` answers a request that opens no socket, as a link preview or a crawler sends, with 426 Upgrade Required, and admits no one for it. It used to admit the request's peer and answer with a socket that workerd refused, so the request got a 500 while its peer kept a seat and a name in the room. A game's Worker no longer needs to turn such a request away before it reaches the room. Nothing breaks; a game deploys its relay again to have the fix.
