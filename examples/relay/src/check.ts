/**
 * Checks a relay, wherever it runs: two peers of a small game play through
 * it and have to end on the same world, two peers gather in the lobby of a
 * game one of them hosts, refuse a third, agree on a map, and play a match
 * of the same game, two gather in a lobby with one ahead of its host and
 * play a match every peer orders from what the lobby says, on another
 * channel of the same room, what a peer says to one other has to reach that
 * one alone, the relay has to
 * refuse a name that is taken and an envelope in another's name, it has to
 * tell a room who joined it and who left, and a peer has to join a game a
 * host began, whose save of 300 KB, then of 3.2 MB, it carries in pieces.
 *
 *   bun run --cwd examples/relay check ws://localhost:8787
 *
 * The address is the relay's own, to which a room and a peer are added:
 * the Node relay of `examples/relay`, the Worker of
 * `examples/relay-cloudflare` with `/rooms` after it, or one of your own.
 */
import { Lobby, Message, Relay, Room, Session } from "@arcadekit/net";
import { NodeRuntime, NodeSocket } from "@effect/platform-node";
import {
  Action,
  App,
  Commands,
  Component,
  Random as Draws,
  Field,
  Plugin,
  Save,
  Seed,
  Singleton,
  State,
  System,
  View,
  World,
} from "arcadekit";
import { Console, Effect, Exit, Fiber, Random, Schema, Stream } from "effect";

const base = process.argv[2];
if (base === undefined) {
  console.error("usage: check <the relay's address, ws:// or wss://>");
  process.exit(2);
}
// A room of its own for each run, so that two checks do not meet.
const room = `check-${Math.random().toString(36).slice(2, 10)}`;

const Purse = Singleton.define(
  "check/Purse",
  { ada: Field.i32, grace: Field.i32 },
  { ada: 0, grace: 0 }
);
class NotSeated extends Schema.TaggedError<NotSeated>()("NotSeated", {
  from: Schema.UndefinedOr(Schema.String),
}) {}
const Tip = Action.define("check/Tip", {
  payload: Schema.Struct({ amount: Schema.Int }),
  error: NotSeated,
});
const tip = Action.handler(Tip, function* ({ amount }, { from }) {
  if (from !== "ada" && from !== "grace") {
    return yield* NotSeated.make({ from });
  }
  (yield* Singleton.Write(Purse))[from] += amount;
});

const wait = (ms: number) =>
  Effect.promise(() => new Promise((r) => setTimeout(r, ms)));

/** A peer in a room of the relay, for as long as the scope it joins in. */
const joinAs = (peer: string, inRoom = room) =>
  Room.join({ relay: base, room: inRoom, me: peer });

/** Waits, a few milliseconds at a time, until something holds. */
const until = (holds: () => boolean, what: string) =>
  Effect.gen(function* () {
    for (let i = 0; i < 400 && !holds(); i++) {
      yield* wait(10);
    }
    if (!holds()) {
      return yield* Effect.die(new Error(`the relay never did this: ${what}`));
    }
  });

/** The lobby of a game of two, who agree on a map. */
const Party = Lobby.plugin({
  players: 2,
  settings: Schema.Struct({ map: Schema.String }),
});
/** How often the players of a match tipped. */
const Tipped = Singleton.define(
  "check/Tipped",
  { tips: Field.i32 },
  { tips: 0 }
);
const Toss = Action.define("check/Toss");
const toss = Action.handler(Toss, function* () {
  if ((yield* State.Reader(Lobby.Phase)).is("playing")) {
    (yield* Singleton.Write(Tipped)).tips += 1;
  }
});
const Gathering = App.define({
  plugins: [View.plugin, Party],
  handlers: [toss],
});

/** A lobby's game that draws on every tick, as a lobby screen's bots would. */
const Churn = System.tick("check/Churn", function* () {
  (yield* Draws).int(0, 9);
});
const Churning = App.define({
  plugins: [
    View.plugin,
    Party,
    Plugin.make("check/Churning", { systems: [Churn] }),
  ],
});
/** A match every peer orders, of dice drawn from the match's seed. */
const Rolled = Singleton.define(
  "check/Rolled",
  { total: Field.i32, rolls: Field.i32 },
  { total: 0, rolls: 0 }
);
const Roll = Action.define("check/Roll");
const roll = Action.handler(Roll, function* () {
  const rolled = yield* Singleton.Write(Rolled);
  rolled.total += (yield* Draws).int(1, 6);
  rolled.rolls += 1;
});
const Dice = App.define({ handlers: [roll] });

/** A pebble on the floor of a game whose save a test makes grow. */
const Pebble = Component.define("check/Pebble", { value: Field.i32 });
const Pile = Action.define("check/Pile", {
  payload: Schema.Struct({ count: Schema.Int }),
});
const pile = Action.handler(Pile, function* ({ count }) {
  const spawns = yield* Commands.spawns(Pebble);
  for (let at = 0; at < count; at++) {
    spawns.spawn(Pebble.of({ value: at }));
  }
});
const Heap = App.define({ handlers: [pile] });

/**
 * A host begins a game of `count` pebbles, 16 bytes of its save each, and a
 * peer joins it through the relay, which carries the save in pieces of a
 * frame: both end on the same world.
 */
const joinsHeap = (count: number) =>
  Effect.gen(function* () {
    const heap = `${room}-heap-${count}`;
    const host = yield* Session.host(Heap, yield* joinAs("arena", heap), {
      channel: "check",
      hz: 30,
    }).pipe(Seed.withSeed(0));
    yield* host.app.enqueue(Pile, { count });
    yield* host.tick();
    const size = Save.encode(yield* Save.make(host.app)).length;
    // The host ticks at its rate while the peer joins.
    let ticking = true;
    const hosting = yield* Effect.forkChild(
      Effect.gen(function* () {
        while (ticking) {
          yield* host.tick();
          yield* wait(1000 / 30);
        }
      })
    );
    const began = performance.now();
    const ada = yield* Session.join(Heap, yield* joinAs("ada", heap), {
      channel: "check",
      host: "arena",
      hz: 30,
      // It runs the host's turns alone, to stop on the host's last tick.
      ahead: 0,
    }).pipe(
      Effect.timeoutOrElse({
        duration: "60 seconds",
        orElse: () =>
          Effect.die(new Error(`a peer never joined a save of ${size} bytes`)),
      })
    );
    const took = performance.now() - began;
    ticking = false;
    yield* Fiber.join(hosting);
    for (let i = 0; i < 400 && ada.app.time.tick < host.app.time.tick; i++) {
      yield* ada.tick();
      yield* wait(5);
    }
    const hashOf = (app: typeof host.app) =>
      Effect.map(app.read(World), (world) => world.hash());
    if (
      ada.app.time.tick !== host.app.time.tick ||
      (yield* hashOf(ada.app)) !== (yield* hashOf(host.app))
    ) {
      return yield* Effect.die(
        new Error(
          `a peer that joined a save of ${size} bytes did not end on its host's world: ticks ${ada.app.time.tick} and ${host.app.time.tick}`
        )
      );
    }
    yield* Console.log(
      `✓ a peer joined a host's game through it, with a save of ${size} bytes, in ${Math.round(took)} ms`
    );
  });

const check = Effect.gen(function* () {
  // --- two peers play a game through it ------------------------------------
  const seats = [];
  for (const peer of ["ada", "grace"]) {
    const session = yield* Session.make(App.define({ handlers: [tip] }), {
      hashEvery: 1,
      me: peer,
      others: [peer === "ada" ? "grace" : "ada"],
      hz: 30,
    }).pipe(Seed.withSeed(0));
    // Held in the check's scope, which closes each when the check ends.
    const connected = yield* Session.connect(session, yield* joinAs(peer), {
      channel: "check",
    });
    seats.push({ peer, app: session.app, session, connected });
  }
  const [ada, grace] = seats as [(typeof seats)[0], (typeof seats)[0]];
  for (let round = 0; round < 60; round++) {
    for (const seat of seats) {
      if (round < 40 && round % 5 === (seat.peer === "ada" ? 0 : 2)) {
        yield* seat.app.enqueue(Tip, { amount: 1 });
      }
      yield* seat.connected.tick();
      yield* wait(5);
    }
  }
  // To rest: a tick at a time, with longer between two than a message takes.
  for (
    let i = 0;
    i < 200 &&
    (ada.app.time.tick !== grace.app.time.tick ||
      ada.session.confirmed < ada.app.time.tick - 1);
    i++
  ) {
    yield* wait(30);
    yield* (
      ada.app.time.tick <= grace.app.time.tick ? ada : grace
    ).connected.tick();
  }
  const purse = { ...(yield* ada.app.read(Singleton.Read(Purse))) };
  const hashOf = (app: typeof ada.app) =>
    Effect.map(app.read(World), (world) => world.hash());
  if (
    ada.app.time.tick !== grace.app.time.tick ||
    (yield* hashOf(ada.app)) !== (yield* hashOf(grace.app)) ||
    purse.ada !== 8 ||
    purse.grace !== 8
  ) {
    return yield* Effect.die(
      new Error(
        `the peers did not end on the same game: ticks ${ada.app.time.tick} and ${grace.app.time.tick}, purse ${JSON.stringify(purse)}`
      )
    );
  }
  yield* Console.log(
    `✓ two peers played ${ada.app.time.tick} ticks through it and hold the same world (${ada.session.stats.rewinds + grace.session.stats.rewinds} rewinds)`
  );

  // --- two peers gather in a lobby, and play a match -------------------------
  // One hosts the game and the other joins it, each under a name of its own.
  // A third is refused, with the lobby's reason, through the relay.
  const lobbyRoom = `${room}-lobby`;
  const [hostName, peerName, thirdName] = yield* Effect.forEach([0, 1, 2], () =>
    Effect.map(
      Random.nextIntBetween(0, 2_147_483_647),
      (n) => `peer-${n.toString(36)}`
    )
  );
  const host = yield* Session.host(
    Gathering,
    yield* joinAs(hostName!, lobbyRoom),
    {
      channel: "check",
      hz: 30,
      entry: Party.entry,
      admit: Party.admit,
    }
  ).pipe(Seed.withSeed(0));
  let hosting = true;
  const ticking = yield* Effect.forkChild(
    Effect.gen(function* () {
      while (hosting) {
        yield* host.tick();
        yield* wait(1000 / 30);
      }
    })
  );
  const comes = (name: string) =>
    Effect.flatMap(joinAs(name, lobbyRoom), (joined) =>
      Session.join(Gathering, joined, {
        channel: "check",
        host: hostName!,
        hz: 30,
        entry: Party.entry,
        // It runs the host's turns alone, to stop on the host's last tick.
        ahead: 0,
      })
    ).pipe(
      Effect.timeoutOrElse({
        duration: "20 seconds",
        orElse: () =>
          Effect.die(new Error(`${name} never came into the lobby's game`)),
      })
    );
  const peer = yield* comes(peerName!);
  const third = yield* Effect.flip(comes(thirdName!));
  if (
    third._tag !== "SessionJoinRefused" ||
    !Schema.is(Lobby.Refused)(third.refusal) ||
    third.refusal.reason !== "too many"
  ) {
    return yield* Effect.die(
      new Error(`a third peer was not refused as too many: ${String(third)}`)
    );
  }
  hosting = false;
  yield* Fiber.join(ticking);
  yield* host.app.enqueue(Party.Set, { map: "dunes" });
  yield* host.app.enqueue(Party.Ready);
  yield* peer.app.enqueue(Party.Ready);
  const playing = (app: typeof host.app) =>
    Effect.map(app.read(State.Reader(Lobby.Phase)), (phase) =>
      phase.is("playing")
    );
  for (
    let i = 0;
    i < 400 && !((yield* playing(host.app)) && (yield* playing(peer.app)));
    i++
  ) {
    yield* host.tick();
    yield* peer.tick();
    yield* wait(1000 / 30);
  }
  for (let round = 0; round < 30; round++) {
    if (round % 3 === 0) {
      yield* host.app.enqueue(Toss);
      yield* peer.app.enqueue(Toss);
    }
    yield* host.tick();
    yield* peer.tick();
    yield* wait(1000 / 30);
  }
  for (let i = 0; i < 200 && peer.app.time.tick < host.app.time.tick; i++) {
    yield* peer.tick();
    yield* wait(10);
  }
  const held = yield* host.app.read(Singleton.Read(Party.Held));
  const tips = (yield* host.app.read(Singleton.Read(Tipped))).tips;
  if (
    peer.app.time.tick !== host.app.time.tick ||
    (yield* peer.app.read(World)).hash() !==
      (yield* host.app.read(World)).hash() ||
    held.players.length !== 2 ||
    held.settings?.map !== "dunes" ||
    tips !== 20
  ) {
    return yield* Effect.die(
      new Error(
        `the peers that gathered in the lobby did not play the same match: ticks ${peer.app.time.tick} and ${host.app.time.tick}, ${tips} tips`
      )
    );
  }
  yield* Console.log(
    `✓ two peers gathered in a lobby, refused a third as ${third.refusal.reason}, agreed on a map and the seed ${held.seed}, and played ${host.app.time.tick} ticks of the same match`
  );

  // --- a match every peer orders, made from what a lobby says -----------------
  // Two gather in a game one hosts, which draws on every tick, and the other
  // runs ahead of its host as a peer does. Each makes a match every peer
  // orders from what `Party.match` says it began with, once it is sure, on
  // another channel of the same room, and both end on the same world.
  const orderRoom = `${room}-order`;
  const [leadName, followName] = yield* Effect.forEach([0, 1], () =>
    Effect.map(
      Random.nextIntBetween(0, 2_147_483_647),
      (n) => `peer-${n.toString(36)}`
    )
  );
  const leadRoom = yield* joinAs(leadName!, orderRoom);
  const lead = yield* Session.host(Churning, leadRoom, {
    channel: "lobby",
    hz: 30,
    entry: Party.entry,
    admit: Party.admit,
  }).pipe(Seed.withSeed(2));
  let leading = true;
  const leadTicks = yield* Effect.forkChild(
    Effect.gen(function* () {
      while (leading) {
        yield* lead.tick();
        yield* wait(1000 / 30);
      }
    })
  );
  const followRoom = yield* joinAs(followName!, orderRoom);
  const follow = yield* Session.join(Churning, followRoom, {
    channel: "lobby",
    host: leadName!,
    hz: 30,
    entry: Party.entry,
  }).pipe(
    Effect.timeoutOrElse({
      duration: "20 seconds",
      orElse: () =>
        Effect.die(new Error(`${followName} never came into the lobby's game`)),
    })
  );
  leading = false;
  yield* Fiber.join(leadTicks);
  yield* lead.app.enqueue(Party.Set, { map: "isles" });
  yield* lead.app.enqueue(Party.Ready);
  yield* follow.app.enqueue(Party.Ready);
  const gathered = [
    { name: leadName!, room: leadRoom, lobby: lead },
    { name: followName!, room: followRoom, lobby: follow },
  ];
  const sure: (Lobby.Begun<{ readonly map: string }, undefined> | undefined)[] =
    [undefined, undefined];
  const sureOn: number[] = [];
  for (let i = 0; i < 400 && sure.some((one) => one === undefined); i++) {
    for (const [at, { lobby }] of gathered.entries()) {
      yield* lobby.tick();
      if (sure[at] === undefined) {
        sure[at] = yield* Party.match(lobby);
        sureOn[at] = lobby.app.time.tick;
      }
    }
    yield* wait(1000 / 30);
  }
  const [atLead, atFollow] = sure;
  if (
    atLead === undefined ||
    atFollow === undefined ||
    JSON.stringify(atLead) !== JSON.stringify(atFollow)
  ) {
    return yield* Effect.die(
      new Error(
        `the peers of a lobby were not sure of the same match: ${JSON.stringify(sure)}`
      )
    );
  }
  const matched = [];
  for (const { name, room: joined } of gathered) {
    const session = yield* Session.make(Dice, {
      hashEvery: 1,
      me: name,
      others: atLead.players.filter((one) => one !== name),
      hz: 30,
    }).pipe(Seed.withSeed(atLead.seed));
    const connected = yield* Session.connect(session, joined, {
      channel: `match-${atLead.began}`,
    });
    matched.push({ app: session.app, session, connected });
  }
  for (let round = 0; round < 45; round++) {
    for (const seat of matched) {
      if (round < 30 && round % 3 === 0) {
        yield* seat.app.enqueue(Roll);
      }
      yield* seat.connected.tick();
    }
    yield* lead.tick();
    yield* follow.tick();
    yield* wait(1000 / 30);
  }
  const [one, two] = matched as [(typeof matched)[0], (typeof matched)[0]];
  for (
    let i = 0;
    i < 200 &&
    (one.app.time.tick !== two.app.time.tick ||
      one.session.confirmed < one.app.time.tick - 1);
    i++
  ) {
    yield* wait(30);
    yield* (
      one.app.time.tick <= two.app.time.tick ? one : two
    ).connected.tick();
  }
  const rolled = { ...(yield* one.app.read(Singleton.Read(Rolled))) };
  if (
    one.app.time.tick !== two.app.time.tick ||
    (yield* one.app.read(World)).hash() !==
      (yield* two.app.read(World)).hash() ||
    one.session.drifted !== undefined ||
    two.session.drifted !== undefined ||
    rolled.rolls !== 20
  ) {
    return yield* Effect.die(
      new Error(
        `the peers of a lobby did not play the same match every peer orders: ticks ${one.app.time.tick} and ${two.app.time.tick}, ${rolled.rolls} rolls`
      )
    );
  }
  yield* Console.log(
    `✓ two peers gathered in a lobby, one ahead of its host, were sure of the match on ticks ${sureOn.join(" and ")} of the lobby's game, and played ${one.app.time.tick} ticks of a match every peer orders, from the seed ${atLead.seed}, on the channel match-${atLead.began} (${rolled.total} from ${rolled.rolls} rolls)`
  );

  // --- what is said to one peer reaches it alone -------------------------------
  // The bystander is a socket with no room, which would drop on arrival
  // what was said to another: it keeps what each envelope the relay passes
  // it says.
  const whispers = `${room}-whispers`;
  const overheard: (number | undefined)[] = [];
  let present = false;
  const bystander = new WebSocket(
    Relay.address(base, { room: whispers, peer: "edsger" })
  );
  bystander.binaryType = "arraybuffer";
  bystander.addEventListener("message", (event: MessageEvent<unknown>) => {
    if (event.data === Message.encodeNotice({ joined: "edsger" })) {
      present = true;
    } else if (event.data instanceof ArrayBuffer) {
      const envelope = Message.decodeEnvelope(new Uint8Array(event.data));
      if (Exit.isSuccess(envelope) && envelope.value.bytes !== undefined) {
        overheard.push(envelope.value.bytes[0]);
      }
    }
  });
  yield* Effect.addFinalizer(() => Effect.sync(() => bystander.close()));
  yield* until(() => present, "let edsger's socket in");
  const [speaker, listener] = yield* Effect.forEach(["ada", "grace"], (peer) =>
    Effect.flatMap(joinAs(peer, whispers), (joined) => joined.channel("check"))
  );
  const bytesOf = (from: Room.Channel) =>
    Effect.map(from.receive(), (arrived) =>
      arrived.flatMap((one) => ("bytes" in one ? [one.bytes[0]] : []))
    );
  yield* speaker!.send(new Uint8Array([1]), { to: "grace" });
  yield* speaker!.send(new Uint8Array([2]));
  const heard: (number | undefined)[] = [];
  for (let i = 0; i < 400 && (heard.length < 2 || overheard.length < 1); i++) {
    heard.push(...(yield* bytesOf(listener!)));
    yield* wait(10);
  }
  // Long enough for a whisper that went astray to arrive.
  yield* wait(100);
  if (heard.join() !== "1,2" || overheard.join() !== "2") {
    return yield* Effect.die(
      new Error(
        `what ada said to grace alone did not reach her alone: grace heard ${heard.join()} and edsger ${overheard.join()}`
      )
    );
  }
  yield* Console.log("✓ what a peer said to one other reached that one alone");

  // --- a name that is taken ---------------------------------------------------
  // A host either closes the socket and says why, or turns the request
  // away before there is a socket, which a peer sees as no connection.
  const taken = yield* Effect.flip(joinAs("ada"));
  if (taken.reason !== "name taken" && taken.code !== 1006) {
    return yield* Effect.die(
      new Error(`a second "ada" was closed with: ${taken.message}`)
    );
  }
  yield* Console.log(
    taken.code === 1006
      ? "✓ a second peer of the same name was turned away at the door"
      : `✓ a second peer of the same name was refused (${taken.code}: ${taken.reason})`
  );

  // --- an envelope in another's name ------------------------------------------
  const other = `${room}-liar`;
  const honest = yield* joinAs("grace", other);
  // Who grace's room says is in it, each time that changes.
  const seen: (readonly string[])[] = [];
  yield* Effect.forkScoped(
    Stream.runForEach(honest.changes, (members) =>
      Effect.sync(() => seen.push(members))
    )
  );
  const listening = yield* honest.channel("check");
  // A socket the relay lets in as ada, which then sends an envelope that says
  // it is from grace, as no room does.
  const forged = yield* Message.encodeEnvelope({
    from: "grace",
    channel: "check",
    toggles: 1,
    bytes: yield* Message.encode({ from: "grace", tick: 0, actions: [] }),
  });
  const refused = yield* Effect.callback<{
    readonly code: number;
    readonly reason: string;
  }>((resume) => {
    const liar = new WebSocket(
      Relay.address(base, { room: other, peer: "ada" })
    );
    liar.addEventListener("message", (event) => {
      if (event.data === Message.encodeNotice({ joined: "ada" })) {
        liar.send(forged);
      }
    });
    liar.addEventListener("close", (event) => {
      resume(Effect.succeed({ code: event.code, reason: event.reason }));
    });
    return Effect.sync(() => liar.close());
  }).pipe(
    Effect.timeoutOrElse({
      duration: "10 seconds",
      orElse: () =>
        Effect.die(
          new Error(
            "the relay never closed a socket that spoke for another, or never told it that it was let in, as a relay older than this check doesn't"
          )
        ),
    })
  );
  yield* until(
    () =>
      seen.some((members) => members.includes("ada")) &&
      seen.at(-1)?.includes("ada") === false,
    "tell grace that ada joined the room and left it"
  );
  const told = yield* listening.receive();
  if (
    refused.reason !== "speaks for another" ||
    told.some((arrived) => "bytes" in arrived)
  ) {
    return yield* Effect.die(
      new Error(
        `an envelope in another's name was not refused: ${refused.code} ${refused.reason}`
      )
    );
  }
  yield* Console.log(
    `✓ an envelope in another's name was refused, and not passed on (${refused.code}: ${refused.reason})`
  );

  // --- who joins the room and who leaves it -----------------------------------
  // The relay told grace's room that ada joined it, and then that she left.
  yield* Console.log(
    `✓ the room was told that a peer joined it and left it (${seen.map((members) => `[${members.join(", ")}]`).join(", then ")})`
  );

  // --- a peer joins a host's game whose save is larger than a frame -----------
  for (const count of [19_000, 200_000]) {
    yield* Effect.scoped(joinsHeap(count));
  }
  yield* Console.log(`The relay at ${base} does what a relay does.`);
});

NodeRuntime.runMain(
  Effect.scoped(check).pipe(
    Effect.provide(NodeSocket.layerWebSocketConstructor)
  )
);
