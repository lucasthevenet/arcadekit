---
"arcadekit": minor
---

A `Transport.Connection` carries bytes as well as text. `send` takes a `Transport.Packet`, which is a string or a `Uint8Array`, and `receive` gives back what was sent. This holds for a WebSocket, a WebRTC link, a `MessagePort`, `Transport.pair`, `Transport.multiplex` and `TestNetwork`.

A protocol of your own that has only text says so where it reads: `typeof packet === "string"`. `maxPacketBytes` and `maxQueuedBytes` count bytes as they are, and text as UTF-8 as before.

Both ends of `Transport.multiplex` need this version, because the first packet of its handshake has a new number.
