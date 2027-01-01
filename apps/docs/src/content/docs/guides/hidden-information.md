---
title: "Hidden information"
topics: [core, spatial]
---

A [room](/guides/server/) confirms every tick of a match, but by default each page runs the whole game as well. `authority: "server"` in `Node.simulation` changes that. The server runs all of the game and has the last word. A page gets only the part that its players may know and runs ahead on that part, so what a player does still shows at once.

- **Choose it for many players or a large world.** What a page does not know costs it no time and no traffic.
- **Choose it when a player must not know something**, such as a hand of cards, a mine or a monster around the corner. The page of that player must not know it either, because whoever owns the machine can read all that is on it.
- **Leave it out for a few friends** in a game that hides nothing. The room then sends only what the players do, and each page works out the rest by itself, random draws included.

`Known` says which part a page gets. It hides something from the players who may not know it, right where the game makes it. A card that nobody else may see and a monster that is too far away to matter are hidden in the same way. So such a game answers two questions: who may know it, and what a rule does where it is not known.

## Hide a value

`known` of `Node.state` names the players who may know the value. This hand is known to its owner, and to everybody once the player shows it.

```ts
import { Context, Effect, Random } from "effect"
import { Input, Known, Node, Node2D, Player } from "arcadekit"

const Moves = Input.actions("Moves", { Draw: Input.button(), Show: Input.button() })

class Hand extends Node.Service<Hand>()("Hand", {
  make: Effect.gen(function*() {
    const open = yield* Node.state(false)
    const cards = yield* Node.state([] as readonly number[], {
      known: Effect.flatMap(open.get, open => open ? Known.everybody : Known.owner)
    })
    const count = yield* Known.reveal(Effect.map(cards.get, cards => cards.length))
    yield* Node.connect(Input.pressed(Moves.Draw), () => Known.wait(Effect.gen(function*() {
      const card = yield* Random.nextIntBetween(1, 13)
      yield* cards.update(cards => [...cards, card])
    })))
    yield* Node.connect(Input.pressed(Moves.Show), () => open.set(true))
    return { cards: cards.get, count }
  })
}) {}

class Table extends Node.Service<Table>()("Table", {
  make: Effect.gen(function*() {
    const hands = yield* Player.each("Hands", Hand)
    return { hands: hands.all }
  })
}) {}
export const CardGame = Node.simulation(Table, { input: [Moves], authority: "server" })
```

Every game that hides something needs `authority: "server"` and does not compile without it. In such a game the numbers of nodes and all random draws come from a secret of the match, so that they tell nothing either. Give a room of such a game no `seed` outside of tests: a player can guess a number, and the room logs a warning.

Give an empty list its type with `as`, as above. In `Node.state<readonly number[]>([], { known })` TypeScript can no longer work out what `known` asks for, so it takes only a name that asks for nothing.

`Node.timer` takes `known` too, for how long it still runs. `Node.announce` takes it for who hears the message.

## Name the players

| Name | Who that is |
| --- | --- |
| `Known.everybody` | All players, and whoever only watches |
| `Known.nobody` | Only the server |
| `Known.owner` | The player whose [branch](/guides/multiplayer/) this is |
| `Known.those(({ slot }) => slot % 2 === 0)` | The players that pass, such as a team |
| `Known.any(Known.owner, team)` | Everybody whom one of these names |

Each of them is an Effect that gives players, so your own can read the game, as the hand does with `open`.

## Hide a node

`Known.only` in `make` hides a node with all below it. The others do not even know that it is there. So only what may be empty can hold such a node: `Node.group`, `Player.each` and `Player.group`. A child that `add` adds is always there, and hiding it does not compile. In a large game, hide what is far away too.

```ts
import { Sight2D } from "arcadekit/spatial"

class Monster extends Node.Service<Monster>()("Monster", {
  make: Effect.fn(function*(home: { readonly x: number; readonly y: number }) {
    yield* Known.only(Sight2D.near)
    const at = yield* Node2D.place(home), health = yield* Node.state(30)
    return { at: at.get, hurt: health.update(health => health - 10) }
  })
}) {}

class Hero extends Node.Service<Hero>()("Hero", {
  make: Effect.gen(function*() {
    yield* Sight2D.eye({ range: 25 })
    const { slot } = yield* Player.Me
    yield* Node2D.place({ x: slot * 40, y: 0 })
  })
}) {}

class Zone extends Node.Service<Zone>()("Zone", {
  make: Effect.gen(function*() {
    yield* Player.each("Heroes", Hero)
    const monsters = yield* Node.group("Monsters", Monster)
    yield* Node.after("1 second", monsters.spawn({ x: 10, y: 0 }))
    return { monsters: monsters.known }
  })
}) {}
export const ZoneGame = Node.simulation(Zone, { authority: "server" })
```

`monsters.known` gives those that this machine knows, which is what a view draws and what a rule about the nearest one asks. `monsters.all` cannot be answered on a page, so it can fail with `Unknown`. The same goes for `find`, for `of` of `Player.each`, and for `Node.known(Monster)` beside `Node.all(Monster)`. What is known has nothing to do with what is late: a rule still waits for a monster whose mesh [is on its way](#while-geometry-is-on-its-way).

The sections of a [streamed world](/guides/level/#give-each-player-their-own-part-of-the-world) can be hidden in the same way, so a page gets only the maps around its own player.

`Sight2D.eye` says where a player sees from and how far. `for` makes it the eye of a whole team. `Sight2D.near` are the players with an eye that reaches the node. `Sight2D.seen({ past })` are those of them with no body in between, for walls. Let an eye reach a little further than the screen, because something comes into sight a moment after the server has seen it.

## Say what happens where it is not known

Reading what `known` hides can fail with `Unknown`, and a rule with an error does not compile. Say one of these:

- **`Known.wait(rule)`** does it where all is known. Elsewhere the rule waits for the server. Drawing a card is one of those.
- **`Effect.catchTag(rule, "Unknown", () => …)`** does something else, such as drawing the back of a card.
- **`Known.server(rule)`** leaves it to the server. The rule can ask for services that no page has, such as a loot table, and a page that joins a room compiles without them.

```ts
class Loot extends Context.Service<Loot, { readonly roll: (luck: number) => string }>()("Loot") {}

export class Chest extends Node.Service<Chest>()("Chest", {
  make: Effect.gen(function*() {
    const item = yield* Node.state("")
    yield* Node.after("2 seconds", Known.server(Effect.gen(function*() {
      yield* item.set((yield* Loot).roll(yield* Random.next))
    })))
    return { item: item.get }
  })
}) {}
```

Setting a value reads nothing, so `cards.set([])` needs none of them. `cards.update` reads, so it does.

## Reveal a part of what is hidden

`Known.reveal` works something out from what is hidden and tells it to everybody who knows the node, such as how many cards a hand has. It is the one way in which something hidden gets out, so search for `reveal` to see all that a game gives away.

The value is worked out when the node is there and again at the end of every tick. Within a tick it says what the last one left. It only reads the game. Give it a `schema` when JSON cannot hold the value.

## Show it

A page reads a match as whoever asks may see it. In the branch of a seat that is the player of this seat. So two people at one screen each get a view with their own hand:

```ts
import { Seat, Session } from "arcadekit"
import { Browser } from "arcadekit/browser"

const HandView = Browser.node(Hand, Effect.fn(function*(h, hand) {
  const cards = yield* Effect.catchTag(hand.cards, "Unknown", () => Effect.succeed([]))
  return h.li(cards.length > 0 ? cards.join(" ") : `${yield* hand.count} cards face down`)
}))
const TableView = Browser.node(Table, h => h.ul(...h.nodes(HandView)))

class Half extends Node.Service<Half>()("Half", {
  make: ({ match }: { readonly match: Session.MatchOf<typeof CardGame> }) => Effect.succeed({ match })
}) {}
const HalfView = Browser.node(Half, (h, { match }) => h.section(h.session(match, TableView)))

class Couch extends Node.Service<Couch>()("Couch", {
  make: Effect.gen(function*() {
    const match = yield* Session.add("Match", CardGame)
    yield* Seat.each("Halves", Half, { in: match, props: () => ({ match }) })
  })
}) {}
export const CouchView = Browser.node(Couch, h => h.main(...h.nodes(HalfView)))
```

Outside of the branches everybody looks at the same picture, so it shows only what all who sit here may know. With one player on the machine that is all this player may know, wherever the view is.

- `match.read`, `match.predicted` and `match.model` give nothing when what they ask for is unknown. Catch `Unknown` inside of them to show something else.
- `Node.follow(Monster, MonsterView, { in: match })` in the branch of a seat makes a node for each monster that this player knows. It ends when the monster goes out of sight.
- A signal of a hidden node and a message that is for others are not heard.
- A `Node.Ref` to a hidden node says nothing of which one it is, and neither does a joint to a hidden body. A ray and `touching` pass over hidden bodies.

## Play it in a room

A [room](/guides/rooms/) opens a game with `authority: "server"` like any other, and a page joins it like any other:

```ts
import { Room } from "arcadekit/server"

export const cardRoom = Room.open(CardGame, { name: "cards" })

export class Online extends Node.Service<Online>()("Online", {
  make: Session.add("Match", CardGame, { at: Session.room("cards") })
}) {}
```

The room runs the game, and the page has its rules. So a player can read the rules in the code of the page, and nothing of the match that they may not know. Keep a rule that nobody may know, such as the odds of a loot table, in a service that only the server has, and ask for it in `Known.server`.

The room sends each page only what the players of that page may know, as what changed since the last tick. The secret of the match, the real numbers of the nodes and what other players press never leave it. How others steer does, once the game [says so](#show-others-where-they-are-now). A monster that goes out of sight and one that dies look the same to the page. Somebody who only watches gets what everybody may know.

`checkpoint` and `recording` of such a match give nothing on a page, because the page does not have the match.

### What a page does ahead of the room

A page runs the rules of the game on the part that it knows, a few ticks ahead of the room. So what a player does shows at once. When the room tells of a tick, the page compares it with what it had guessed. Was it right, nothing happens. Was it wrong, it goes on from what the room said and runs the ticks after that again. `match.predicted` and `match.read` [work as in any match](/guides/multiplayer/#show-what-is-confirmed-or-predicted), and so does `match.progress`.

Most rules need nothing for that. A few do something else on a page:

- **A rule that asks for something unknown does nothing at all there.** What it had done until then is taken back. The result comes from the room. `Known.wait` around a part of a rule makes that part wait, and the rest shows at once.
- **A rule that draws a random number waits for the room too**, because only the room knows what it draws. The hand above gets its card one round trip after the press. What `make` draws does not wait.
- **Only an `Unknown` in the type of a rule can be answered there.** `Effect.catchTag` does that for a hidden value. A draw, the input of others, and ground that is not here show nothing in the types. A rule waits for those also when it takes every error away, such as with `Effect.exit`. One case is different: as long as a page never had a node of a class, it cannot say whether that class hides. `all` and `find` fail with `Unknown` there, whatever their types show, and a rule that takes every error away goes on with that.
- **`Known.server` and `Known.reveal`** run only in the room.
- **What another player does is unknown**, so a rule that reads their input waits.
- **A rule that fails does nothing there either.** A page can be in a state that the room never has. The room fails in the same way when the rule itself is wrong.
- **A bot that asks for a random number** makes all input of its player wait, because the page cannot tell what they do together. Draw it in a rule and keep it in a state that the bot reads.

A page can be wrong. A ray passes over a body that it does not know, a body with a joint to one falls, and a hero that the page thinks is dead may have been healed by somebody out of sight. Put what must not be taken back in `Known.server`, such as a death or the end of a round.

### While geometry is on its way

The triangles of a mesh and the heights of a [crater](/guides/land/#dig-in-a-game-with-authority-server) go to a page beside the match, the nearest first. No tick waits for them. The room tells of everything else at once. So a page can know for a moment that a state has a new mesh, and not have the triangles yet. Who asks decides what they get then:

| Who asks | What they get |
| --- | --- |
| A view, and whatever else draws | What was there before: the last mesh, the last ground, and the nodes that are here |
| A rule that runs ahead of the room | Nothing. It [waits for the room](#what-a-page-does-ahead-of-the-room), as one that draws a random number does |
| `match.read`, `match.model`, `Node.confirmed` and `h.confirmed` | Nothing, until all that they ask for is here |

So what is confirmed never mixes an old mesh with a new number beside it. This needs nothing from a game, apart from what a view shows while there is no answer. It also holds for these:

- **A new node comes when its meshes are there**, those in its props and those in the states that its players may know, because its `make` and its views may read them. Until then the page is told of what class the node is, and where its bodies and its land are. It learns that much a little early, but only of what its players may know. The root of the game is always there, and a node that is there stays when a state of it gets another mesh.
- **That a node is not there is an answer too, and so is which one is the first.** So while one is missing, a rule waits that asks for nodes of its class, with `all`, `known`, `find`, `nearest` or `Node.part`. One that asks `poseOf` for a node that it does not find waits as well, and so does one that asks what is cast, or what the mode is, when that got a mesh. The branch of a player is different, and so is a section of a level world: `of` names one that can be no other, so it waits only when it does not find it. A view gets what is here.
- **A body stands still on the page** when it would move to where something is missing, or when it has a joint to a body that is not here yet. A rule that asks what is there, with a ray, `slide` or `touching`, waits. That goes for bodies in space and in the plane.
- **A body that gets another mesh keeps the one that it had** until the new one is there.
- **A signal with a mesh that the page does not have is not heard there.** Send a name or a number in it instead.

A page gets each mesh once. When it has much more than it uses, it and the room forget what no node has any more.

### Show others where they are now

What others do gets to a page late. Without more, it shows them where they were when the room last told of them. `shares` lets a page walk them on:

```ts
const Drive = Input.actions("Drive", { Gas: Input.axis(), Steer: Input.axis() })
const Weapons = Input.actions("Weapons", { Fire: Input.button() })

class Tank extends Node.Service<Tank>()("Tank", {
  make: Effect.gen(function*() {
    const at = yield* Node2D.place(), fuel = yield* Node.state(100, { known: Known.owner })
    yield* Node.process(Effect.gen(function*() {
      const { Gas, Steer } = yield* Input.read(Drive), dt = yield* Node.delta
      yield* at.update(at => ({ x: at.x + Gas * 8 * dt, y: at.y + Steer * 8 * dt }))
    }))
    yield* Node.connect(Input.pressed(Weapons.Fire), () => Known.wait(fuel.update(fuel => fuel - 1)))
  })
}) {}

class Battle extends Node.Service<Battle>()("Battle", {
  make: Effect.asVoid(Player.each("Tanks", Tank))
}) {}
export const BattleGame = Node.simulation(Battle, { input: [Drive, Weapons], authority: "server", shares: [Drive] })
```

Whoever knows a player is now also told how that player holds `Gas` and `Steer`. The page takes it that they go on like that, and it is wrong only when they turn. In a test with 64 tanks and a round trip of 100 ms, others were 1.3 cm off on average with `shares`, and 10 cm without.

- It takes whole groups of `input`. Put into a group of its own what others may know.
- It tells what is held: an axis, or a button that is down. It never tells of a press or of a message.
- It tells only those who know every [branch](/guides/multiplayer/) of the player and every node that asks for these actions. Who is out of sight stays so, and so does how they steer.
- Ask for these actions in the branch of the player, or in a system of a world. When any other node asks, such as the root with `Player.anyone.read(Drive)`, nobody is told, because nothing says then whom that moves.
- What a node holds back with `Input.capture` is told as not held.

A place that was wrong is not corrected in one jump. The page draws it on its way to the right one, for about a tenth of a second. What was put somewhere else, such as a hero who comes back to life, is there at once.

### When many play

Working out what each of a hundred players may know, and sending it, takes a room more time than the rules do. `packets` says how many packets a second each page gets:

```ts
export const zoneRoom = Room.open(ZoneGame, { name: "zone", packets: 20 })
```

The match and the pages still run 60 ticks a second. A page runs the rules on between two packets, so what its own player does shows at once, as before. What changes is what a page cannot work out: that somebody turned, or was hit, gets there up to two ticks later. Each page has its turn in another tick, so the room has as much to do in one as in the next.

- **Leave it out for a small match.** A packet for every tick shows others best, and a room with few players has the time.
- **Use `shares` with it.** Without that others stand still between two packets.
- **Whoever only watches gets every tick**, because their page does not run ahead.
- **All that was said comes along.** A signal or a message from a tick without a packet is in the next one.

A room of a game with `authority: "server"` waits one tick for a frame that is late, and then goes on without it. So one slow link holds up nobody. A press in a late frame still counts, in the next tick or soon after. `confirmationDelay` of the [room](/guides/server/#own-the-clock) makes it wait longer.

### What it asks of a game

A page makes each node with the `make` of the game, and then fills in what it was told. That asks a few things of a game:

- **What `make` draws at random or reads from `Node.tick` is something else on a page.** Keep it in a state when anybody has to see it, as `Node.state(yield* Random.next)` does.
- **What `make` adds and declares follows from its props.** A `make` that sometimes declares a state more, by a random number, ends the link as `refused`.
- **Props are for everybody who may know the node.** `make` [cannot read the state of another node](/guides/nodes/#know-what-make-may-read), so a value from there comes as a prop. When that is a secret, hide the whole node, or keep it in a `Node.state` with `known` that the handler sets after `spawn`.
- **A class says `Known.only` in all of its nodes or in none.** Say `Known.only(Known.everybody)` where nobody is kept from one. A page then knows for which classes `all` cannot be answered. Of a class that it has never seen, `all` gives a view nothing, as if there were none. A rule that runs ahead on the page waits for the room there, because some may be hidden.
- **A ray and `touching` on a page meet the bodies that it knows.** The page works that out when you ask, which costs a step of the solver in each tick in which you do.
- **A message can name a node.** `new Strike({ target: monster.self })` means the same monster in the room, for as long as the page is told of it. A node that the page thinks is there, and that the room has not told of yet, means nothing in a message, and neither does one that is gone.
- **What is sent is JSON**: states, props, signals and messages. Give what is not a `schema`.

The props of the game itself go to every page in the match. So does the order in which the nodes joined that a page knows, but not how many others came in between.

What a state says is told as it is. So a clip that plays since its node was made says how old the node is, and so does the clock of a node that `Node.timeScale` has slowed down. Start such a thing when the node comes into sight, if nobody may know its age.

A room for a game with `authority: "server"` gives each connection one player by default, because somebody with two players sees for both sides. Set `players` of `room.admit` to let two people play at one screen. A seat that has no player there sees nothing of the match in its branch.

## Test it

A [story](/guides/testing/) runs all of a game and reads all of it, also what is hidden. `story.read(table => table.hands)` needs nothing said about `Unknown`.

The types say what a rule reads, and not what it writes. So a rule can still copy something hidden to where everybody sees it. `Story.twins` finds that. It plays two matches that differ only in what one player may not know, and gives the first thing by which this player can tell them apart, or nothing.

```ts
import { Story } from "arcadekit/testing"

const [me, them] = [Player.Id.make("0"), Player.Id.make("1")]
const leak = Story.twins(CardGame, {
  roster: [me, them], blind: me, ticks: 60,
  one: (hands, tick) => { if (tick === 10) hands.raise(them, Moves.Draw) },
  other: (hands, tick) => { if (tick === 12) hands.raise(them, Moves.Draw) }
})
// { tick: 10, what: "count of a Hand of player 1", one: 1, other: 0 }
```

Here it finds the count, which is public on purpose. Let the second match do something that nobody may notice, such as a monster that walks where no hero sees it, and expect `undefined`. It finds only what happens in these two matches, and not a constant that `make` works out and offers.
