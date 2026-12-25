---
"arcadekit": minor
---

Two browsers can play one `Session.online` match over WebRTC, without a server. One player's page runs `SessionHost` and opens the link with `Transport.invite`. The other page joins with `Transport.accept`:

```ts
// In the page that hosts
const guest = yield* Transport.invite(invite => sendAndWaitForReply(invite), { iceServers })
yield* host.serve("1", guest)

// In the page that joins
const connection = yield* Transport.accept(invite, reply => send(reply), { iceServers })
```

- The game carries the invite and the reply, each one line of text, in any way it likes. Arcadekit contacts no service and has no default STUN server.
- Confirmed ticks travel on a reliable, ordered channel. Input travels on a reliable, unordered one, so a lost packet does not hold up the input after it.
- The hosting player can cheat, and the match ends when they leave. The [multiplayer guide](https://arcadekit.dev/guides/multiplayer/#connect-two-browsers-without-a-server) says how.
