/**
 * What the types of hidden things refuse. Every case is a compile error, so checking the types is the test: a line under
 * `@ts-expect-error` that starts to compile fails it.
 */
import { Context, Effect, type Option, type Scope } from "effect"
import { Known, Message, Mode, Node, Node2D, Player, Session } from "arcadekit"
import { Browser } from "arcadekit/browser"
import { Groups } from "arcadekit/physics/2d"
import { Room } from "arcadekit/server"
import { Sight2D } from "arcadekit/spatial"
import { Story } from "arcadekit/testing"

type Same<A, B> = (<T>() => T extends A ? 1 : 2) extends (<T>() => T extends B ? 1 : 2) ? true : false
const same = <A, B>(_: Same<A, B>) => {}

// A rule that reads what may not be known says what happens then.
class Gun extends Node.Service<Gun>()("Gun", {
  make: Effect.gen(function*() {
    const shells = yield* Node.state(5, { known: Known.owner }), low = yield* Node.state(false), read = Effect.flatMap(shells.get, n => low.set(n < 2))
    same<typeof shells, Node.HiddenState<number>>(true)
    // @ts-expect-error nothing is said of a page that does not know it
    yield* Node.process(read)
    // @ts-expect-error a change of it reads it too
    yield* Node.process(shells.update(n => n + 1))
    // Setting it asks nothing.
    yield* Node.process(shells.set(3))
    yield* Node.process(Known.wait(read))
    yield* Node.process(Effect.catchTag(read, "Unknown", () => low.set(false)))
    yield* Node.process(Known.server(read))
    const fuse = yield* Node.timer("1 second", Node.free, { known: Known.nobody })
    yield* Node.process(fuse.start())
    // @ts-expect-error how long it still takes is a secret
    yield* Node.process(fuse.left)
    const count = yield* Known.reveal(shells.get)
    // What is revealed is known.
    yield* Node.process(Effect.flatMap(count, n => low.set(n < 2)))
    // @ts-expect-error a rule that can fail with something else is no rule
    yield* Node.process(Known.wait(Effect.fail("late")))
    // A type that is written out leaves no room to infer what the audience asks for.
    yield* Node.state<readonly number[]>([], { known: Known.nobody })
    yield* Node.state([] as readonly number[], { known: Known.owner })
    // @ts-expect-error it would hide that this has to be the branch of a player
    yield* Node.state<readonly number[]>([], { known: Known.owner })
    // @ts-expect-error a name is not a list of players
    yield* Node.state(0, { known: Effect.succeed("somebody") })
    // One that everybody knows is as before.
    const open = yield* Node.state(0), rest = yield* Node.timer("1 second")
    same<typeof open, Node.State<number>>(true)
    same<typeof rest, Node.Timer>(true)
    return { shells: shells.get, count, low: low.get }
  })
}) {}
class Armory extends Node.Service<Armory>()("Armory", {
  make: Effect.gen(function*() {
    const guns = yield* Player.each("Guns", Gun)
    // The guns are no secret, only what is in them.
    same<typeof guns, Player.Branches<Effect.Success<ReturnType<typeof Gun.make>>>>(true)
    return { guns: guns.all, shells: Effect.flatMap(guns.all, guns => Effect.forEach(guns, gun => gun.shells)) }
  })
}) {}

// The game says that the server runs all of it.
const Shooter = Node.simulation(Armory, { authority: "server" })
Session.run(Shooter)
// @ts-expect-error `authority: "server"` is missing
Session.run(Node.simulation(Armory))
// @ts-expect-error there is no other authority to name
Session.run(Node.simulation(Armory, { authority: "pages" }))
declare const some: "server" | undefined
// @ts-expect-error nor may it depend
Session.run(Node.simulation(Armory, { authority: some }))
// A game that hides nothing can have it too, and names nothing else either.
class Open extends Node.Service<Open>()("Open", { make: Effect.void }) {}
Session.run(Node.simulation(Open, { authority: "server" }))
// @ts-expect-error there is no other authority to name
Session.run(Node.simulation(Open, { authority: "pages" }))
// @ts-expect-error it is a word, and not a switch
Session.run(Node.simulation(Open, { authority: true }))

// A node whose being there is a secret is only where one can be missing.
class Spy extends Node.Service<Spy>()("Spy", { make: Effect.as(Known.only(Known.owner), { name: "spy" }) }) {}
class Cell extends Node.Service<Cell>()("Cell", {
  make: Effect.gen(function*() {
    const spies = yield* Player.each("Spies", Spy), more = yield* Player.group("More", Spy), n = yield* Node.state(0)
    const known: Effect.Effect<readonly { readonly name: string }[]> = spies.known
    // @ts-expect-error a page cannot say how many there are
    yield* Node.process(Effect.flatMap(spies.all, all => n.set(all.length)))
    // @ts-expect-error nor that a player has none
    yield* Node.process(spies.of("a" as Player.Id))
    // @ts-expect-error nor which ones a node made
    yield* Node.process(more.all)
    // @ts-expect-error nor all of them in the game
    yield* Node.process(Node.all(Spy))
    yield* Node.process(Effect.flatMap(Effect.all([known, more.known, Node.known(Spy)]), all => n.set(all.flat().length)))
    yield* Node.process(Known.wait(Effect.flatMap(Node.all(Spy), all => n.set(all.length))))
    yield* Node.process(spies.renew("a" as Player.Id))
    return { n: n.get }
  })
}) {}
Session.run(Node.simulation(Cell, { authority: "server" }))
// @ts-expect-error `authority: "server"` is missing
Session.run(Node.simulation(Cell))

class Mine extends Node.Service<Mine>()("Mine", {
  make: ({ x }: { readonly x: number }) => Effect.gen(function*() {
    yield* Node2D.place({ x, y: 0 })
    yield* Known.only(Sight2D.seen({ past: Groups.make(1) }))
  })
}) {}
class Field extends Node.Service<Field>()("Field", {
  make: Effect.gen(function*() {
    const mines = yield* Node.group("Mines", Mine)
    yield* Node.process(mines.spawn({ x: 1 }))
    yield* Node.process(mines.free(({ x }) => x > 1))
    // @ts-expect-error a page cannot say that there is none
    yield* Node.process(mines.find(({ x }) => x === 1))
    // @ts-expect-error a page cannot say how many there are
    yield* Node.process(mines.all)
    yield* Node.process(mines.known)
  })
}) {}
Session.run(Node.simulation(Field, { authority: "server" }))
class Fixed extends Node.Service<Fixed>()("Fixed", { make: Mine.add("Mine", { x: 1 }) }) {}
// @ts-expect-error a child that `add` adds is always there
Session.run(Node.simulation(Fixed, { authority: "server" }))
// @ts-expect-error and so is the root
Session.run(Node.simulation(Mine, { authority: "server" }), { props: { x: 1 } })

// A helper that takes any class says nothing of one that hides, so the game refuses it.
const holderOf = <Self, Offered, Made extends Offered, R>(type: Node.Class<Self, Offered, {}, R, string, Made>) =>
  class Holder extends Node.Service<Holder>()("Holder", {
    make: Effect.gen(function*() {
      const all = yield* Node.group("All", type)
      return { count: Effect.map(all.all, all => all.length) }
    })
  }) {}
class Ghost extends Node.Service<Ghost>()("Ghost", { make: Known.only(Known.nobody) }) {}
class Stone extends Node.Service<Stone>()("Stone", { make: Effect.void }) {}
Session.run(Node.simulation(holderOf(Stone)))
// @ts-expect-error the helper would count ghosts that a page does not know of
Session.run(Node.simulation(holderOf(Ghost), { authority: "server" }))

// Of a class that hides nothing, everything is as before.
class Rock extends Node.Service<Rock>()("Rock", { make: Effect.succeed({ size: 1 }) }) {}
class Hill extends Node.Service<Hill>()("Hill", {
  make: Effect.gen(function*() {
    const rocks = yield* Node.group("Rocks", Rock)
    same<typeof rocks, Node.Group<{}, { size: number }>>(true)
    // @ts-expect-error everybody knows all of them
    void rocks.known
    const all: Effect.Effect<readonly { readonly size: number }[], never, Node.Current> = Node.all(Rock)
    yield* Node.process(all)
  })
}) {}
Session.run(Node.simulation(Hill))

// Who may know it is asked as a handler of the node, so it can ask for what is around that.
class Room2 extends Node.Contract<Room2, { readonly dark: Effect.Effect<boolean> }>()("Room2") {}
class Lamp extends Node.Service<Lamp>()("Lamp", {
  make: Known.only(Effect.flatMap(Room2, room => Effect.flatMap(room.dark, dark => dark ? Known.nobody : Known.everybody)))
}) {}
class Cellar extends Node.Service<Cellar>()("Cellar", { make: Effect.asVoid(Node.group("Lamps", Lamp)) }) {}
// @ts-expect-error no Room2 is above it
Session.run(Node.simulation(Cellar, { authority: "server" }))
Session.run(Node.simulation(Node.implement(Room2, {
  make: Effect.gen(function*() {
    yield* Cellar.add("Cellar")
    return { dark: (yield* Node.state(true)).get }
  })
}), { authority: "server" }))
class Ownerless extends Node.Service<Ownerless>()("Ownerless", { make: Effect.asVoid(Node.state(0, { known: Known.any(Known.nobody, Known.owner) })) }) {}
// @ts-expect-error it is in the branch of no player
Session.run(Node.simulation(Ownerless, { authority: "server" }))
Session.run(Node.simulation(Ownerless, { authority: "server", players: 1 }))

// An eye without `for` is that of the player it belongs to.
class Eye extends Node.Service<Eye>()("Eye", { make: Sight2D.eye({ range: 1 }) }) {}
class Tower extends Node.Service<Tower>()("Tower", { make: Sight2D.eye({ range: 1, for: Known.those(({ slot }) => slot === 0) }) }) {}
// @ts-expect-error it is in the branch of no player
Session.run(Node.simulation(Eye))
Session.run(Node.simulation(Tower))

// An announcement for some players still has to be in `emits`.
class Peeked extends Message.make("Peeked") {}
class Peek extends Node.Service<Peek>()("Peek", { make: Node.process(Node.announce(new Peeked(), { known: Known.owner })) }) {}
class Peeks extends Node.Service<Peeks>()("Peeks", { make: Effect.asVoid(Player.each("Peeks", Peek)) }) {}
Session.run(Node.simulation(Peeks, { emits: [Peeked], authority: "server" }))
// @ts-expect-error `authority: "server"` is missing
Session.run(Node.simulation(Peeks, { emits: [Peeked] }))
// @ts-expect-error it is not in `emits`
Session.run(Node.simulation(Peeks, { authority: "server" }))

// Hidden things can be in a mode.
class Guard extends Node.Service<Guard>()("Guard", {
  make: Effect.asVoid(Mode.make<{ Calm: void }>()("Mood", "Calm", () => ({ Calm: Node.state(0, { known: Known.nobody }) })))
}) {}
Session.run(Node.simulation(Guard, { authority: "server" }))
// @ts-expect-error `authority: "server"` is missing
Session.run(Node.simulation(Guard))

// Only who runs all of the game provides what the server alone asks for.
class Loot extends Context.Service<Loot, { readonly roll: Effect.Effect<string> }>()("Loot") {}
class Clock extends Context.Service<Clock, { readonly now: Effect.Effect<number> }>()("Clock") {}
class Chest extends Node.Service<Chest>()("Chest", {
  make: Effect.gen(function*() {
    const item = yield* Node.state(""), hour = yield* Node.state(0)
    yield* Node.process(Known.server(Effect.gen(function*() {
      if ((yield* Node.delta) > 0) yield* item.set(yield* (yield* Loot).roll)
    })))
    yield* Node.process(Effect.gen(function*() { yield* hour.set(yield* (yield* Clock).now) }))
  })
}) {}
const Treasure = Node.simulation(Chest, { authority: "server" })
type Needs<T> = T extends Effect.Effect<any, any, infer R> ? Exclude<R, Scope.Scope> : never
const [ran, opened, told] = [Session.run(Treasure), Room.open(Treasure, { name: "a" }), Story.simulate(Treasure)]
same<Needs<typeof ran>, Loot | Clock>(true)
same<Needs<typeof opened>, Loot | Clock>(true)
same<Needs<typeof told>, Loot | Clock>(true)
// @ts-expect-error a rule for the server needs `authority: "server"`, because without it every page runs all rules
Session.run(Node.simulation(Chest)).pipe(Effect.provideService(Loot, { roll: Effect.succeed("") }))
const home = Session.add("Match", Treasure), away = Session.add("Match", Treasure, { at: Session.room("a") })
declare const place: Session.Place
const either = Session.add("Match", Treasure, { at: place })
same<Extract<Needs<typeof home>, Loot | Clock>, Loot | Clock>(true)
same<Extract<Needs<typeof away>, Loot | Clock>, Clock>(true)
same<Extract<Needs<typeof either>, Loot | Clock>, Loot | Clock>(true)

// Whoever runs all of a game reads all of it. A view says what it shows of what its player does not know.
export const reads = Effect.gen(function*() {
  const session = yield* Session.run(Shooter), story = yield* Story.simulate(Shooter), room = yield* Room.open(Shooter, { name: "a" })
  same<typeof all, number[]>(true)
  const all = session.read(it => it.shells), alike: readonly number[][] = [story.read(it => it.shells), yield* room.read(it => it.shells)]
  return [all, ...alike]
})
class GunView extends Node.Service<GunView>()("GunView", {
  make: Effect.fnUntraced(function*(gun: Node.Observed<typeof Gun>) {
    const text = yield* Node.state("")
    // @ts-expect-error the gun may be that of somebody else
    yield* Node.process(Effect.flatMap(gun.shells, n => text.set(`${n}`)))
    yield* Node.process(Effect.flatMap(Effect.catchTag(gun.shells, "Unknown", () => Effect.succeed("?")), n => text.set(`${n}`)))
    yield* Node.process(Effect.flatMap(gun.count, n => text.set(`${n}`)))
  })
}) {}
class Page extends Node.Service<Page>()("Page", {
  make: Effect.gen(function*() {
    const match = yield* Session.add("Match", Shooter), shells: Effect.Effect<Option.Option<readonly number[]>> = match.read(it => it.shells)
    yield* Node.follow(Gun, GunView, { in: match })
    // @ts-expect-error a page hides nothing from whoever sits at it
    yield* Node.state(0, { known: Known.nobody }) satisfies Effect.Effect<unknown, never, Node.Making | Node.OnPage>
    return { shells }
  })
}) {}
void [Browser, Page]
