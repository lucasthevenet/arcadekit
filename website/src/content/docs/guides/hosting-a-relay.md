---
title: "Hosting a relay"
description: "Peers on different machines meet at a relay. Learn the functions a relay host calls, how peers are identified, and how to host a relay on Node or Cloudflare."
---

A **relay** is where peers on different machines meet. Each peer opens a WebSocket to it, at an address that names a room and the peer, and the relay forwards what one peer sends to the others in the room. [Rooms](rooms.md) and [relays and wires](transports-and-relays.md) cover the peer's side.

`@arcadekit/net/Relay` is a handler, not a server. Its plain functions decide what to do with a connection and with what it sends, and whatever accepts the sockets calls them. The module imports only Effect, so it runs anywhere Effect does.

## Call the relay from a host

```ts
import * as Relay from "@arcadekit/net/Relay";
import { Exit, Option } from "effect";

// What the host knows: who is connected, and each member's socket.
declare const present: readonly Relay.Member[];
declare const socketOf: (member: Relay.Member) => WebSocket;
// The name the request proves its sender holds, from a token or a session.
declare const proven: Relay.Proven;

// A peer asks to join, at the address it connected to.
export const onConnect = (url: string, socket: WebSocket) => {
  const joined = Relay.join(url, proven, present); // Exit<Member, Refused>
  if (Exit.isFailure(joined)) {
    const refused = Option.getOrUndefined(Exit.findErrorOption(joined));
    socket.close(refused?.code, refused?.reason);
    return undefined;
  }
  // The room is told who came in, and the newcomer who is there.
  for (const { to, data } of Relay.joined(joined.value, [
    ...present,
    joined.value,
  ])) {
    (to.peer === joined.value.peer ? socket : socketOf(to)).send(data);
  }
  return joined.value; // { room, peer }, to keep with the connection
};

// A member sent something: an envelope comes as bytes.
export const onMessage = (from: Relay.Member, data: string | ArrayBuffer) => {
  const deliveries = Relay.forward(from, data, present); // Exit<Delivery[], Refused>
  if (Exit.isFailure(deliveries)) {
    const refused = Option.getOrUndefined(Exit.findErrorOption(deliveries));
    socketOf(from).close(refused?.code, refused?.reason);
    return;
  }
  for (const { to, data } of deliveries.value) {
    socketOf(to).send(data);
  }
};

// A member's socket closed, and the member is no longer in `present`.
export const onClose = (gone: Relay.Member) => {
  for (const { to, data } of Relay.left(gone, present)) {
    socketOf(to).send(data);
  }
};
```

- `Relay.join(url, proven, present, options)` decides whether a peer may join, from the address it asked for, the name the host proved it holds, and who is already in the room. It refuses an address without a room or a peer, a name other than the proven one, a name already taken in that room, a full room, and a name that the room's `peers` doesn't list. Room and peer names are at most 64 characters.
- `Relay.forward(member, data, present, options)` decides what to forward from what a member sent: the bytes the member sent, unchanged, for every other member of its room. Each is a `Message.Envelope`, of which the relay reads only who sent it, and none of the bytes it carries, so a room's channels may say anything, one session's as much as another's. It refuses text, since an envelope comes as bytes, bytes that aren't an envelope and nothing more, anything longer than `maxLength` bytes, and an envelope that claims to be from anyone but the member that sent it.
- `Relay.joined(member, present)` and `Relay.left(member, present)` return the notices for a member that joins or leaves the room, as text. Every other member gets `{"joined":"ada"}` or `{"left":"ada"}`, and the member who joined gets a `joined` of its own first, so it knows it was let in, then one for each member already there. With these notices, a peer that comes back after its socket dropped is sent again what it missed, and `Session.connect` lists who left in `away`. A member can't send a notice itself, since a notice isn't an envelope and `forward` refuses it.
- `present` is everyone connected, as the host tracks them. The functions keep no state between calls, so a host that sleeps between messages can call them. `Relay.Member` is the schema to store a member with.

`join` and `forward` take these options:

| Option | Default | What it does |
| --- | --- | --- |
| `maxPeers` | `8` | The most peers in a room. One more is refused with `"room full"` |
| `peers` | Any name | The only names a room admits, for a game that knows its players |
| `maxLength` | `65_536` | The longest envelope a member may send, in bytes. A longer one is refused with `"too long"` |

A refusal is a `Relay.Refused`:

- The host closes the socket with its `code` and `reason`. The reason is short, such as `"name taken"`, since a close frame carries at most 123 bytes, and the room of the peer whose socket closed fails with it, in its `Room.Closed`.
- Its `message` gives more detail, with names, for logs.
- Its `status` is the matching HTTP status, for a host that rejects the request instead of upgrading it. A page learns nothing from an HTTP rejection, so a host that wants the peer to know why accepts the socket and then closes it. A room turned away with a status fails at once with 1006, so `Room.join` doesn't try a taken name again for a second, as it does when the socket closes with `"name taken"`.

`Exit.findErrorOption` reads the refusal out of the `Exit`, typed, as an `Option<Relay.Refused>`. It is `None` only when the relay failed with a defect, a bug in the relay, and the host above then closes the socket with no code. A host written in `Effect.gen` can `yield*` the `Exit` instead, since an `Exit` is an `Effect`, and handle the refusal with `Effect.catchTag("RelayRefused", ...)`.

## Check who connects under a name

The relay authenticates the sender. A peer declares its name once, when it connects, and is held to it. The relay refuses an envelope in another peer's name, and the host closes the socket. The `from` a handler receives is therefore the peer the relay admitted under that name.

Who may use a name is the host's to prove, from whatever the request carries, such as a token or a session. `join` takes the name it proved, and refuses the peer with `"not your name"` when the address asks for another:

```ts
import * as Relay from "@arcadekit/net/Relay";

// Your own check of the request, such as a signed token's subject.
declare const playerOf: (request: Request) => string;
declare const present: readonly Relay.Member[];

export const admit = (request: Request) =>
  Relay.join(request.url, playerOf(request), present);
```

A host that proves nothing passes `Relay.anyone`, and `join` admits whoever first asks for a free name. That suits a relay on a network whose machines trust each other, such as the Node example below, and lets anyone claim any name on one open to strangers.

## Host a relay on Node

`Relay.make(options)` makes a relay that tracks connections itself, and tells each room who joins and leaves. `relay.connect(url, proven, send)` returns an `Exit` of a connection, which fails when the peer may not join. Call the connection's `receive` with what the peer sent, and its `close` when the peer leaves.

[`examples/relay`](../../../../../examples/relay) wraps it in a WebSocket server on Node, in about forty lines. `bun run --cwd examples/relay start` runs it on port 8787, or on `PORT` if set. Two machines on the same network can play through it as it is. It passes `Relay.anyone`, so it proves nothing of who connects.

## Host a relay on Cloudflare

`@arcadekit/net/Relay/Cloudflare` gives the relay's rooms on Cloudflare, a Durable Object per room, which Cloudflare puts to sleep between messages. A game declares them with [Alchemy](https://alchemy.run), and writes the Worker in front of them:

```sh
npm install @arcadekit/net arcadekit effect alchemy @alchemy.run/cloudflare @effect/platform-node
```

`@effect/platform-node` is what the `alchemy` command runs on under Node, as `npx alchemy` runs it. Started by Bun, as `bun run` and `bunx` start it, the command runs itself under Bun, and needs `@effect/platform-bun` instead.

The game's Worker extends the rooms with a class of its own, and sends each peer on to the room its address names:

```ts title="src/worker.ts"
import * as Cloudflare from "@alchemy.run/cloudflare";
import { Room } from "@arcadekit/net/Relay/Cloudflare";
import { Effect } from "effect";
import { HttpServerRequest } from "effect/http/HttpServerRequest";

export class GameRoom extends Room("GameRoom", { maxPeers: 16 }) {}

export default Cloudflare.Worker(
  "Relay",
  { main: import.meta.url },
  Effect.gen(function* () {
    const rooms = yield* GameRoom;
    return {
      fetch: Effect.gen(function* () {
        const request = yield* HttpServerRequest;
        // One room per name, the last part of the path: /rooms/<room>?peer=<name>.
        const { pathname } = new URL(request.url, "https://relay");
        const room = pathname.split("/").findLast((part) => part !== "") ?? "";
        return yield* rooms.getByName(room).fetch(request);
      }),
    };
  })
);
```

`alchemy.run.ts`, beside the game's `package.json`, deploys the Worker:

```ts title="alchemy.run.ts"
import * as Cloudflare from "@alchemy.run/cloudflare";
import * as Alchemy from "alchemy";
import { Effect } from "effect";

import Relay from "./src/worker.ts";

export default Alchemy.Stack(
  "my-game-relay",
  { providers: Cloudflare.providers(), state: Alchemy.localState() },
  Effect.gen(function* () {
    const relay = yield* Relay;
    return { url: relay.url };
  })
);
```

- `alchemy dev` runs the relay on your machine in workerd, with no Cloudflare account, at `http://localhost:1337`. A peer connects to `ws://localhost:1337/rooms/<room>?peer=<name>`. `alchemy deploy` deploys it to an account and prints its address.
- `Alchemy.localState()` keeps the stack's state in `.alchemy/`, beside the file. A stack that several people or a CI deploy keeps it in the account instead: `Cloudflare.state()`.
- The Worker is the game's: it can answer other requests itself, and hands a room only the requests that are its peers'.
- That relay proves nothing, as `Relay.anyone`: anyone may take any free name.
- [`examples/relay-cloudflare`](../../../../../examples/relay-cloudflare) is this relay, in a game of the repository. `bun run --cwd examples/relay-cloudflare start` runs it.

### Set the caps of the rooms

`Room(name, options)` takes the options of `join` and `forward` above: `maxPeers`, `peers` and `maxLength`. Every room of the class uses them, and with none it has the defaults: 8 peers, any name, and envelopes of 65,536 bytes at most.

`name` names the rooms' binding, and the class Cloudflare makes each room of. Renaming it later starts a new namespace of rooms.

### Prove who connects

A room proves who connects with `prove`, beside the caps. Alchemy runs it once for each room, as Cloudflare makes the room, so it can take the game's bindings, and it returns the check the room runs on each peer's request:

```ts
import * as Cloudflare from "@alchemy.run/cloudflare";
import * as Relay from "@arcadekit/net/Relay";
import { Room } from "@arcadekit/net/Relay/Cloudflare";
import { Effect } from "effect";
import type { HttpServerRequest } from "effect/http/HttpServerRequest";

// Each session's token, and the one name it lets its holder play under.
export const Sessions = Cloudflare.KV.Namespace("Sessions");

export class GameRoom extends Room("GameRoom", {
  maxPeers: 16,
  prove: Effect.gen(function* () {
    const sessions = yield* Cloudflare.KV.ReadNamespace(Sessions);
    return (request: HttpServerRequest) =>
      Effect.gen(function* () {
        const { searchParams } = new URL(request.url, "https://relay");
        const token = searchParams.get("token");
        if (token === null) {
          // A guest, under any free name.
          return Relay.anyone;
        }
        const peer = yield* sessions.get(token).pipe(Effect.orDie);
        if (peer === null) {
          return yield* new Relay.Refused({
            reason: "not your name",
            message: "No session has that token.",
            status: 401,
            code: 1008,
          });
        }
        return peer;
      });
  }).pipe(Effect.provide(Cloudflare.KV.ReadNamespaceBinding)),
}) {}
```

- The check returns the one name the request may use, or `Relay.anyone` to let it take any free name. The room refuses a peer whose address asks for another name, with the HTTP status 403.
- A check that fails with a `Relay.Refused` turns the peer away with its status and message.
- The Worker hands the room the peer's request whole, and the room proves who it is from that request, never from a name the peer chose. A peer gets nothing past the check by what it sends.

### How the room works

A host that sleeps between messages calls `join`, `forward`, `joined` and `left` itself, and stores the connected members somewhere durable.

- The room keeps nothing in memory. Cloudflare hibernates a Durable Object between messages while it keeps the object's sockets open. Each socket carries its member as an attachment, which the room reads back on every call. The four functions need nothing more.
- A peer refused there is rejected with the HTTP status before a socket exists, so it learns only that it didn't connect.
- A request that opens no socket, as a link preview or a crawler sends, is answered with 426 Upgrade Required before `join` runs, so it takes no seat and no name.
- The others in a room are told that a peer left when its socket ends: with a close, with no close frame, or with an error, as when the peer breaks the WebSocket protocol or sends a frame larger than workerd reads.
- A peer whose socket has closed while the room still lists it gets nothing, and the others still get what is theirs.
- The entry targets Alchemy 2.0.0-beta.87. `alchemy` and `@alchemy.run/cloudflare` are optional peers of `@arcadekit/net`, which no other entry of it imports, so a game that hosts no relay installs neither.

Behind an API Gateway on AWS, a function per event calls the same functions, and a table stores the connected members: `join` and `joined` on connect, `forward` on each message, and `left` on disconnect, with the member's row deleted.

### Upgrade `@arcadekit/net`

The rooms are part of `@arcadekit/net`, and Alchemy bundles the `@arcadekit/net` the game installs into the Worker. A deployed relay runs the `Relay` it was deployed with, until the game deploys it again.

After an upgrade of `@arcadekit/net` whose changelog changes what a relay forwards, deploy the relay with the pages that use it. A game whose pages and relay are installed apart installs the same version of `@arcadekit/net` in both.

## Test a relay

`bun run --cwd examples/relay check <address>` tests a relay wherever it runs. It passes when:

- two peers play a small game through it and end on the same world;
- a second peer with a taken name is refused;
- an envelope in another peer's name is refused;
- a room is told that a peer joined it and left it.

Run it against the Node relay at `ws://localhost:8787`, or against the Cloudflare one under `alchemy dev` at `ws://localhost:1337/rooms`.

### Test a relay on Cloudflare in Vitest

Alchemy's test harness, `@alchemy.run/test`, deploys a game's stack for the tests of a Vitest file, in workerd on your machine as `alchemy dev` does, with no Cloudflare account. It is released with Alchemy, at the same version:

```sh
npm install --save-dev @alchemy.run/test@2.0.0-beta.87 vitest
```

A test file beside `alchemy.run.ts` deploys the stack once, before its tests, and each test is an Effect that drives the Worker at the address the stack returns:

```ts
import * as Cloudflare from "@alchemy.run/cloudflare";
import * as Test from "@alchemy.run/test/Vitest";
import { Effect } from "effect";
import { expect } from "vitest";

import Stack from "./alchemy.run.ts";

const { test, beforeAll, afterAll, deploy, destroy } = Test.make({
  providers: Cloudflare.providers(),
  dev: true,
});

const relay = beforeAll(deploy(Stack));
afterAll(destroy(Stack));

/** Whether a peer at `address` connects, and its socket, to close. */
const connect = (address: string) =>
  Effect.callback<{ connected: boolean; socket: WebSocket }>((resume) => {
    const socket = new WebSocket(address);
    socket.addEventListener("open", () =>
      resume(Effect.succeed({ connected: true, socket }))
    );
    socket.addEventListener("error", () =>
      resume(Effect.succeed({ connected: false, socket }))
    );
  });

test(
  "a second peer of a taken name is refused",
  Effect.gen(function* () {
    const { url } = yield* relay;
    const address = `${url?.replace(/^http/, "ws")}/rooms/lobby?peer=ada`;
    const first = yield* connect(address);
    const second = yield* connect(address);
    first.socket.close();
    expect([first.connected, second.connected]).toEqual([true, false]);
  })
);
```

- `destroy` stops workerd after the last test, whether the tests pass or fail. A run you interrupt, as with Ctrl-C, leaves workerd running.
- The harness keeps the stack's state, the Worker's bundle and the rooms' storage in `.alchemy/`, in the folder Vitest runs in.
- The Worker listens on port 1337 under the harness as under `alchemy dev`. Give it `dev: { port: 0 }` to listen on a port of the system's choosing, so that a test runs beside `alchemy dev`.
- Alchemy reports what it runs to its own telemetry. With `ALCHEMY_TELEMETRY_DISABLED=1`, a test calls nothing off your machine.
- [`packages/net/test/Cloudflare.test.ts`](../../../../../packages/net/test/Cloudflare.test.ts) tests the rooms of `@arcadekit/net` this way, behind a game's Worker. It checks what `check` can't: a peer that drops or breaks the WebSocket protocol is announced to the room once, a closed socket stops no delivery, and a room keeps to its caps and to its proof.

## Read more

- [Several players](../concepts/several-players.md) explains what peers send each other.
- [`Relay`](/reference/net/Relay) and [`Room`](/reference/net/Room) in the API reference.
- [`@arcadekit/net/Relay/Cloudflare`](/reference/net/Relay/Cloudflare) in the API reference.
