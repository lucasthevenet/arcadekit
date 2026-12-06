# @arcadekit/relay-cloudflare

The relay of an [arcadekit](https://www.npmjs.com/package/arcadekit) game on Cloudflare: a Worker, the front door every peer connects to, and a Durable Object per room, which calls [`@arcadekit/net/Relay`](https://arcadekit.dev/reference/net/Relay). [Alchemy](https://alchemy.run) declares and deploys it.

> @arcadekit/relay-cloudflare is alpha: a minor version may break its interface, and the changelog says how.

## Installation

```sh
npm install @arcadekit/relay-cloudflare @arcadekit/net arcadekit effect alchemy @alchemy.run/cloudflare @effect/platform-node
```

`@effect/platform-node` is what the `alchemy` command runs on, Bun's `bun run` included. Under `bun --bun`, it needs `@effect/platform-bun` as well.

A game that needs nothing more than the relay writes its `alchemy.run.ts`, with `Relay()` from `@arcadekit/relay-cloudflare/alchemy`, and runs `alchemy dev` or `alchemy deploy`. A game that proves who connects writes its own main module with `relay({ prove, routes })`. A game that wants rooms of other caps than 8 peers and messages of 64 KiB exports its own `RelayRoom` from that module, a class that extends `Room` and sets `static options = { maxPeers, peers, maxLength }`. [Hosting a relay](https://arcadekit.dev/guides/hosting-a-relay) says how.

The relay a game deploys runs the `@arcadekit/net` the game installs, a peer of this package. After an upgrade of `@arcadekit/net`, deploy the relay again.

## Links

- [Hosting a relay](https://arcadekit.dev/guides/hosting-a-relay): the guide.
- [Reference](https://arcadekit.dev/reference/relay-cloudflare): the API.
- [Example](https://github.com/lucasthevenet/arcadekit/tree/main/examples/relay-cloudflare): a game's relay, in one file.
- [Releases](https://github.com/lucasthevenet/arcadekit/releases): what changed, and what breaks.
- [Issues](https://github.com/lucasthevenet/arcadekit/issues): bug reports and feature requests.
