# RFC 0001: Nodes and scenes

Status: proposed. Nothing in `packages/` changes with this RFC. It is a design, a type-checked sketch of the API, a
whole game written against that sketch, and two benchmarks.

| File | What it is |
|---|---|
| `README.md` | The design. |
| `decisions.md` | How the design was chosen: the three candidates, what was taken from each, what was rejected. |
| `sketch/api.ts` | The public API as declarations. No bodies. |
| `sketch/game.ts` | Scrapyard, a complete game written against `api.ts`: cars, turrets, shells, pickups, a horde, menus, HUD, sound, and tests. The tests are type-checked and have never run. |
| `sketch/misuse.ts` | 54 mistakes the types refuse, each with the error it must produce. |
| `sketch/inference.ts` | 22 equalities on what the types infer, so the sketch cannot pass by inferring `any`. |
| `bench/today.ts` | What child scenes cost in the kernel today. |
| `bench/node-table.mjs` | A prototype of the proposed node table, to put numbers on the cost model. |

Check the sketch with `pnpm run build:core && pnpm run rfc:check`.

## Summary

Today a game is a tree of scenes, and a scene is a good home for a screen, a match or a set of rules. It is a poor
home for a car. This RFC replaces the scene tree with a tree of **nodes**, in the way Godot has one, and keeps what
makes arcadekit different from Godot: a tick is a pure function from one commit to the next, so rollback, replay,
replication and tests keep working.

A car in the proposed API is one definition. It is a rigid body, it has six parts, it keeps its own state, and it says
what it does when it is told to drive, when it is hit, and when its turret fires:

```ts
export const Car = Node.simulation({
  name: "Car",
  base: RigidBody2D,
  mortal: true,
  props: { name: Schema.String },
  shares: { health: Schema.Finite, boost: BoostState, near: Schema.Array(CarRef) },
  accepts: [Drive, Hit, Collected],
  emits: [Destroyed]
})

export const CarScene = Car.scene({
  needs: [Driver, Arena],
  state: { health: Schema.Finite, boost: BoostState },
  body: () => Body.dynamic({ shape: Shape.box(2.4, 1.3), linearDamping: 0.6, angularDamping: 4 }),
  parts: {
    frontLeft: Node.part(WheelScene, { props: { steers: true }, at: { x: 0.8, y: -0.7 } }),
    // three more wheels
    turret: Node.part(TurretScene),
    sensor: Node.part(SensorScene, { props: { radius: 14 } })
  },
  timers: {
    burnt(self) { self.state.boost = "cooling"; self.timers.cooled.start(4 * Hz) },
    cooled(self) { self.state.boost = "ready" }
  },
  init: () => ({ health: 100, boost: "ready" }),
  share: ({ state, parts }) => ({ health: state.health, boost: state.boost, near: parts.sensor.shared.near }),
  on: {
    // Shortened here: `Collected`, the boost and the wheels are in sketch/game.ts.
    Drive(self, { throttle, steer, aim, fire }) {
      self.applyForce(/* along the heading */)
      self.velocity.angular = steer * 2.5
      self.parts.turret.send(new Aim({ angle: aim, trigger: fire }))
    },
    Hit(self, { damage, by }) {
      if (self.state.health === 0) return
      self.state.health = Math.max(0, self.state.health - damage)
      if (self.state.health > 0) return
      self.emit(new Destroyed({ by }))
      self.free()
    }
  },
  hears: {
    Turret: {
      Fired(self, { x, y, angle }) {
        self.above(Arena).send(new Launch({
          x, y, angle, vx: self.velocity.x, vy: self.velocity.y, firer: self.ref, by: self.above(Driver).ref
        }))
      }
    }
  }
})
```

The full version is in `sketch/game.ts`. The rest of this document explains each line of it.

## The problem

An entity such as a car has three possible homes today, and none of them holds all of it.

1. **Fields of a parent's model, with free functions.** This is what Ion Rush does in `race.ts`. The car has no name
   in the tree, no messages of its own and no view of its own. Every rule about cars lives in the scene that owns
   the list, which grows with every feature.
2. **A keyed child scene.** This is what the `harbor` fixture does with its boats. The child has state and messages,
   but no transform and no body. The parent keeps a list in its model, returns the same list again from `children`,
   and places every child view by hand. Each child also costs real time (see the numbers below).
3. **An ECS entity.** This is what `snowballs` does. The entity has a body and is cheap, but its behavior is spread
   over a prefab, several systems and renderer query code, and the world is sealed inside one scene.

What a larger game wants is the second home with the body of the third: something that is one definition, has a place
in the world, owns its parts, and can be spawned and freed.

The second home is also too slow to carry a game. Measured on this branch with `bench/today.ts` (Node 22, one parent
with N keyed child scenes, each moving every tick):

| Child scenes | Every child moves | Every child also emits on every fourth tick |
|---|---|---|
| 100 | 0.32 ms per tick | 0.69 ms |
| 1,000 | 5.3 ms | 19.8 ms |

A 60 Hz tick has 16.7 ms, and an online match can re-run up to twelve ticks in one frame. The emit column is worse than
linear because routing a message scans every node and sorts by position in a list.

## What Godot gets right, and what cannot be copied

Godot's model is small. A node has a type, a place in a tree and a script. A scene is a saved subtree that can be
instanced as one node of another scene. A parent calls its children and children signal their parent. That is the
shape this RFC takes.

Three things cannot be copied, because arcadekit promises more than Godot does:

- **A Godot node is a mutable object, and other nodes hold pointers to it.** A simulation that rolls back cannot have
  either. Here a node is a record in a commit, and a reference to it is data.
- **A Godot method call runs at once, so the result of a frame depends on the order nodes are processed in.** Here a
  message is delivered in the next round, and a handler reads other nodes as they stood when the round began. The
  order handlers run in cannot change the outcome.
- **A Godot node draws itself.** Here simulation nodes know nothing of renderers. What a kind looks like is said once
  per renderer, outside the simulation, and a stage draws the tree.

| Godot | This RFC |
|---|---|
| Node | A node: one record in the tree |
| `class_name Car`, `extends RigidBody2D` | A kind: `Node.simulation({ name: "Car", base: RigidBody2D })` |
| A scene file and its script | A scene: `Car.scene({ parts, slots, state, ... })` |
| `@export var` | `props` |
| `$Turret`, `@onready` | `self.parts.turret` |
| `add_child(Shell.instantiate())` | `self.slots.shells.spawn({ props, at, velocity })` |
| `queue_free()` | `self.free()`, or `self.slots.shells.free(ref)` from the parent |
| `_ready`, `_physics_process` | `ready`, `step` |
| `signal fired`, `connect` | `emits: [Fired]`, and `hears: { Turret: { Fired } }` in the parent |
| Calling a method of a child | `child.send(message)` |
| `owner`, autoloads, `get_node("../..")` | `needs: [Arena]`, then `self.above(Arena)` |
| Groups | `self.all(Car)` |
| `body_entered`, `get_overlapping_bodies` | `meets`, `touch`, `leave`, `touching(Car)` |
| Timer nodes | `timers: { reload }`, `self.timers.reload.start(20)` |
| `NodePath`, object references | `Ref<"Car">`, a string that is safe in state, messages and checkpoints |
| Sprites and `_draw` | `Canvas.look(Car, draw)`, collected in a stage |
| `AudioStreamPlayer2D` | `Sound.look` for loops, `Sound.cue` for one-shots |
| `MultiMesh`, the server APIs | `Swarm2D`: one node that owns many bodies |
| `change_scene_to_file`, `get_tree().paused` | State of a local node, followed by `select` |
| Scene inheritance, reparenting, `_exit_tree` | Not offered. See "What is left out". |

## Vocabulary

- A **node** is one thing in the game: a car, a wheel, a shell, a match, a menu.
- A **kind** is the contract of a node: its name, its base, its props, what it shares, what it accepts and what it
  emits. Other modules import the kind and nothing else. It replaces today's contract.
- A **scene** is a kind completed with state, children and behavior. It is what gets instanced. One kind can have
  several scenes: Scrapyard's `Driver` has a human scene and a bot scene, and the car cannot tell them apart.
  It replaces today's logic.
- A **look** says how a kind appears in one renderer. A **stage** is a set of looks that draws a tree. Together they
  replace today's view.
- The **tree** is all the nodes of one simulation, or all the local nodes of one machine.

The word "scene" changes meaning: from "a thing in the tree" to "the template a thing is made from", which is what
it means in Godot.

## A kind

```ts
export const Turret = Node.simulation({ name: "Turret", base: Node2D, accepts: [Aim], emits: [Fired] })
```

| Option | Meaning |
|---|---|
| `name` | Unique in a tree. It is the key in `hears`, in looks and in references. |
| `base` | What the node can do beyond holding state. Exactly one. Default: none. |
| `props` | Given when the node is made. |
| `shares` | The schema of what other nodes, looks, tests and replicas may read. |
| `accepts` | Calls down: messages others may send to it. A scene must handle every one. |
| `emits` | Signals up: messages it announces to its parent. |
| `input` | The actions it reads from its owner. |
| `captures` | The actions nothing outside its subtree receives while it lives. As today. |
| `mortal` | It may free itself, so it can only be spawned: never a part, a selected child or a session root. |

`Node.local` declares a kind of this machine instead: a menu, a match shell, a settings panel. It has no base and is
never in a checkpoint. The two tiers are the ones arcadekit has today.

A node's state is not in its kind. State is private, so it belongs to the scene.

## A scene

A scene has three kinds of content: what the node keeps (`state`, `init`), what is below it (`parts`, `slots`,
`select`), and what it does (`ready`, `step`, `on`, `hears`, `press`, `timers`, `touch`, `leave`).

### Children: three ways to exist, one per slot

Every child sits under a name in its parent. How it got there is one of three ways, and the name says which.

**Parts** exist exactly as long as their parent. They are declared with `Node.part` and reached as
`self.parts.turret`. A car's wheels and turret are parts. Types know a part is alive, so there is nothing to check.

**Spawn slots** hold children that handlers make and free. A slot is declared by naming a scene. Only the node that
declares it can spawn into it or free from it:

```ts
slots: { shells: ShellScene, wrecks: WreckScene },
on: {
  Launch(self, { x, y, angle, vx, vy, firer, by }) {
    self.slots.shells.spawn({ props: { firer, by }, at: { x, y, angle }, velocity: { x: vx, y: vy } })
  }
}
```

`spawn` returns the reference of the new node at once. A `mortal` node can also end itself with `self.free()`.

**Selected slots** hold children that follow the parent's state. They are declared with `Node.each`, and one pure
function says who is in them:

```ts
slots: { walls: Node.each(WallScene), humans: Node.each(HumanDriver), bots: Node.each(BotDriver) },
select: ({ props, roster }) => ({
  walls: Walls,
  humans: roster.map((player, at) => ({ key: player, owner: player, props: { name: player, start: at } })),
  bots: Array.from({ length: props.bots }, (_, at) => ({
    key: `bot-${at}`, props: { name: `Bot ${at + 1}`, start: roster.length + at }
  }))
})
```

Children are matched by key. A new key makes a node, a missing key frees one, and a kept key keeps its node. A member
who joins gets a driver, and one who leaves takes driver and car along, without a handler for either. `select` is
asked again only after a round in which the node's own state or props changed, or when the roster did. This is today's
`children` function, kept for the cases it suits: a level, the members of a match, the screens of an application.

A slot has exactly one of these modes. `select` cannot name a spawn slot, and a handler cannot spawn into a selected
one. Both are compile errors. So the question "who decides what is in this slot?" always has one answer.

Scrapyard's application shows why the third mode is worth keeping. One value says what is on screen, and the screens
follow it, so two screens can never show at once:

```ts
state: { showing: Showing },   // Title | Match { game } | Results { standings }
slots: { title: Node.each(TitleScene), match: Node.each(MatchScene), results: Node.each(ResultsScene) },
select: ({ state: { showing } }) => ({
  title: showing._tag === "Title" && {},
  match: showing._tag === "Match" && { props: { game: showing.game } },
  results: showing._tag === "Results" && { props: { standings: showing.standings } }
})
```

### State and handlers

A handler is given `self` and returns nothing. It assigns to its own state, calls its own capabilities, and talks to
other nodes:

```ts
Hit(self, { damage, by }) {
  if (self.state.health === 0) return
  self.state.health = Math.max(0, self.state.health - damage)
  if (self.state.health > 0) return
  self.emit(new Destroyed({ by }))
  self.free()
}
```

`self.state` is assignable one level deep. A nested value is replaced, never edited, so commits can share it.
Everything a handler does is recorded and applied at the end of the round. A tick that fails discards all of it, and
the commit before it stands, as today.

This replaces the transition chain (`$.set(...).emit(...)`). The chain existed so that a handler could not forget to
return an effect. A handler that returns nothing has nothing to forget.

`self` is valid only while the handler runs. Using it later, from a callback or a promise, throws.

Timers are named. A checkpoint keeps the name and the tick it is due, never a function:

```ts
timers: { expired: self => self.free() },
ready: self => self.timers.expired.start(2 * Hz)
```

### Who may read what

A node's state is its own. Nobody else can read it, and the types have no path to it. What others read is what the
kind `shares`: the kind declares the schema, and the scene computes the value from what the node owns and from what
its own children share.

```ts
share: ({ state, parts }) => ({ health: state.health, boost: state.boost, near: parts.sensor.shared.near })
```

`share` is pure and is computed the first time a round asks. Looks, tests, the HUD and replicas all read the same
value, so there is one definition of what a car shows to the world. The cost is a line of boilerplate where state
and shared value are the same.

## Talking to other nodes

There are four relations, and each has one way.

| To | Way | Example |
|---|---|---|
| A child or any node you hold | `handle.send(message)` | `self.parts.turret.send(new Aim({ angle, trigger }))` |
| Whoever holds you | `self.emit(message)` | `self.emit(new Fired({ x, y, angle }))` |
| An ancestor you depend on | `needs`, then `self.above(Kind)` | `self.above(Arena).send(new Launch(...))` |
| Anyone, read only | `handle.shared`, `self.all(Kind)`, `self.get(Kind, ref)` | `self.all(Car)` |

**Down.** A parent holds its children and tells them what to do. A message is delivered in the next round of the
same tick. The types refuse a message the kind does not accept.

**Up.** `emit` says what happened, to the direct parent and nobody else. The parent listens by the kind of the child:

```ts
hears: { Turret: { Fired(self, muzzle, turret) { /* ... */ } } }
```

The connection is the parent-child relation itself. There is no `connect`, no listener list in a checkpoint, and no
way to hear a grandchild. A signal does not bubble: `Health.Depleted` from a reusable part would otherwise reach every
ancestor that happens to have a health part of its own.

The third argument is the child that spoke, read as the round began like any other node. A child that freed itself in
the round it spoke is given as it stood when it was removed, which is how the driver learns where its car died.

**Far up.** A node deep in the tree often needs something only an ancestor can do. A turret fires, and the arena owns
the shells. Passing that through every level in between is the relay code that makes large Godot projects reach for
autoloads. Here a scene declares the ancestors it depends on, and gets a typed handle to them:

```ts
needs: [Driver, Arena],
hears: {
  Turret: {
    Fired(self, { x, y, angle }) {
      self.above(Arena).send(new Launch({ x, y, angle, /* ... */ by: self.above(Driver).ref }))
    }
  }
}
```

`needs` is checked. A scene that needs an `Arena` cannot be placed in a tree without one above it, and cannot be the
root of a session. The requirement travels up through parts and slots until a node of that kind satisfies it, in the
way an Effect requirement travels to the Layer that provides it.

The rule for choosing between the two ways up: `emit` states a fact and does not know who hears it, and `above` asks
a named ancestor for something. The turret emits `Fired` because a turret should work on anything. The car asks the
arena because a car in this game knows it lives in one.

**Reading.** `self.all(Car)` lists every car in the tree, oldest first. A handle exposes `props`, `shared`, `owner`
and what the base adds, such as `pose` and `velocity`. All of it is as the round began. The one exception is what a
node wrote itself: its own state, transform and velocity read back at once.

**References.** `Ref<"Car">` is a string and is plain data. It goes in state, props and messages, and it is the same
string on every machine and after every restore. `self.get(Car, ref)` answers a handle, or `undefined` once the node
is gone. A message to a node that is gone is dropped and counted.

A fact of the tree needs no reference. A driver's car is the node in its `car` slot, so `self.slots.car.first` is the
car and nothing stores a second note of it. A car is owned by whoever owns its driver, so the camera finds this
machine's car with `all(Car).find(car => car.owner === me)`.

## Bases: what a node is

A kind extends exactly one base, as a Godot script extends one class. The base adds members to `self`, to what others
see, to the scene options and to the options of `spawn`.

| Base | Adds |
|---|---|
| none | State, behavior and children only. A driver, a match, a rule set. |
| `Node2D` | `transform` relative to the parent, `pose` in the world. A wheel, a turret. |
| `RigidBody2D` | A body the solver moves: `pose`, `velocity`, `applyForce`, `applyImpulse`, `teleport`. |
| `StaticBody2D` | A body that never moves. |
| `Area2D` | A region that notices bodies and stops none. It follows its parent. `touching(Kind)` lists what is inside. |
| `World2D` | The one physics world of the bodies below it. |
| `Swarm2D(columns)` | One node that owns many bodies of one shape, as rows. |

A base is defined through one interface, `BaseRuntime`, so that the kernel imports neither physics nor a renderer and
3D bases or bases from another package are additions. The sketch declares the half of it that concerns one node:
`enter`, `exit`, `self`, `seen`, and the schema of what the base keeps in a record. The half that concerns a tick is
not sketched: applying intents, stepping a world, reporting contacts, and saving and restoring a world. Today's
`Physics2D.Engine` service does that work and a world would call it. The hooks are open question 9.

**Bodies.** The body of a node is a row of the ECS world of the nearest `World2D` above it. `Car.scene` says
`body: () => Body.dynamic(...)`, and `spawn` says where it starts. A body kind without a world above it does not
compile.

Handlers write intents: a force, or an assigned velocity. A node reads its own assigned velocity back at once, others
see it from the next round, and the next physics step starts from it. An intent written after the step of this tick,
in `touch` or in a handler it leads to, waits in the body's row and acts in the next tick. The row is in the
checkpoint.

**Contacts are typed.** A scene lists the kinds it wants to meet and handles each by name:

```ts
meets: [Car, Wreck, Wall, Horde],
touch: {
  Car(self, car) {
    if (car.ref === self.props.firer) return
    car.send(new Hit({ damage: 25, by: self.props.by }))
    self.free()
  },
  Wreck: self => self.free()
}
```

There is no `contact.other` to inspect and no cast. A node never touches its own ancestors or descendants, so a
sensor does not notice the car it is part of. `leave` is the end of a touch, including when the other node was freed.
A touch that ends by a free is reported in the next round of the same tick, without a physics step.

**Areas keep their own list.** `touching(Car)` is what the solver says is inside the region. A sensor therefore needs
no state and no handlers:

```ts
export const SensorScene = Sensor.scene({
  area: ({ radius }) => ({ shape: Shape.circle(radius) }),
  meets: [Car],
  share: ({ touching }) => ({ near: touching(Car) })
})
```

**Crowds.** A node costs a record, a path and a place in the dispatch tables. That is right for dozens or hundreds
of things with their own behavior, and wrong for 2,000 drones that all do the same. A swarm is one node whose bodies
are rows of the same physics world as everything else:

```ts
const HordeScene = Horde.scene({
  body: () => Body.dynamic({ shape: Shape.circle(0.35), linearDamping: 1 }),
  ready(self) { for (let at = 0; at < self.props.count; at++) self.rows.spawn({ at: /* ... */ }) },
  step(self) { self.rows.forEach(({ pose, velocity }) => { /* steer toward the nearest car */ }) },
  meets: [Shell, Car],
  touch: {
    Shell(self, _, { mine }) { if (mine !== null) self.rows.remove(mine) },
    Car(self, car, { mine }) { if (mine !== null) self.rows.remove(mine); car.send(new Hit({ damage: 5, by: null })) }
  }
})
```

A shell hits a drone like anything else, because both are bodies of one solver. Each side of the touch does its own
half: the horde removes the row and the shell frees itself. This is the rule that settles "node or ECS": **every row
belongs to a node**. The ECS stays what it is, as the storage under worlds and swarms. A game author meets it through
`rows`. Registering systems on a world, as a scene's `world` option allows today, stays possible for cases a swarm
does not cover. That option is not in the sketch.

## The tick

A tick is still a pure function from a commit and the input of one tick to the next commit.

1. **Open.** Take the last commit. Apply the roster and route input, with captures, as today. If the roster changed,
   `select` is asked of every node that has one, as at a boundary.
2. **Round 0.** For every node, in this order: `ready` if it was made at open, timers that are due in the order the
   scene declares them, presses, then `step`.
3. **Boundary.** After every round, in this order:
   1. Writes become visible.
   2. Nodes freed in the round are removed with everything below them, and their touches end.
   3. Nodes spawned in the round are made, oldest parent first, then in the order that parent asked. A spawn whose
      parent was just removed is dropped.
   4. `select` is asked of every node whose state or props changed, parents before children. A kept child that is
      given new props here is asked in the same pass.

   A node made at a boundary runs `init`, and its parts and selected children are made with it.
4. **Rounds 1 and up.** In a round a node runs `ready` if it is new, then its contacts, then its mail. Then a
   boundary. This repeats until a round sends nothing and makes nothing. More than 64 rounds fails the tick.
5. **Physics.** Each world applies the intents written so far, places areas under their parents, and steps its solver
   once.
6. **Contacts.** `touch` and `leave` run as a round, and rounds continue as in step 4 until quiet. There is no second
   physics step. An intent written from here on waits in the body's row for the next tick.
7. **Check.** State that changed is checked against its schema, and `invariant` is asked of nodes that changed.
8. **Commit.** If anything failed, the tick is discarded and the last commit stands.

Four rules make the result independent of the order handlers run in, as it is today:

- A handler reads other nodes as the round began. It writes only its own state, transform and intents, and reads
  those back at once.
- Structure changes only at a boundary. Only the parent that declares a slot changes what is in it, and a mortal node
  may free itself.
- What one node receives in a round has one order. Mail comes oldest sender first, then in the order sent. Contacts
  come by solver substep, then oldest other node first, then by row.
- After `self.free()` a node runs nothing more. Mail it already sent is delivered.

"Oldest" is by a birth number. It comes from a counter in the commit and is given in the order of step 3. A swarm
follows the same rules for its rows, and how to do that cheaply is open question 4.

The kernel keeps the reverse-order probe it has today, which runs handlers backwards in tests and compares.

**A shot, round by round.** Round 0: the driver reads the trigger and sends `Drive` to its car. Round 1: the car
sends `Aim` to its turret. Round 2: the turret emits `Fired`. Round 3: the car hears it and sends `Launch` to the
arena. Round 4: the arena spawns a shell. Round 5: the shell runs `ready`. Then physics moves it. The shell leaves the
muzzle in the tick the trigger was read. The design aims for a round to cost only the nodes that have mail in it.

**Spawned nodes act in the tick they are made.** This is why mail never waits across ticks, and why a commit holds
no inbox. The alternative, making nodes at the end of the tick, needs held mail in the checkpoint and shows a shell
one tick late. It remains the fallback if incremental structure changes prove too slow; see "Open questions".

**Contacts are handled in the tick physics found them**, as today's kernel does. Handling them at the start of the
next tick would put the pending contacts in every commit and show every hit a tick late. A shell that overlaps two
cars in one step still hits one of them: its first `touch` frees it, and it runs nothing more.

## Identity, commits and restore

**A reference is a path.** The root is its kind's name. A part adds `/name`. A child of a slot adds `/slot#serial`,
where the serial comes from a counter in the parent's record and is never used twice:

```
Arena/humans#0/car#2/turret
```

A path is the same on every machine because it depends only on what the parent did. The same spawn after a rollback
gets the same path, which is what lets a predicted shell and the confirmed one be one node. A path is never reused, so
a stale reference cannot come to mean a newer node. Selected children get a serial as well, and their key is data on
the record, so a key that leaves and returns is a new node.

**A commit holds** the tick, the seed, the roster, the node table, a birth counter, and the snapshot of each world.
The snapshot of a world holds its bodies, the intents that wait in their rows, and the pairs that touch. A node's
record holds its path, its birth number, its scene, its parent, its key and owner, its props, its state, what its base
keeps (a transform), its timers by name, the children of each slot in order with the next serial, and its random
stream. Records are immutable. A commit shares every record and every column chunk the tick did not change, so keeping
the last twelve commits costs what changed in twelve ticks.

A commit never holds a node whose `ready` has not run, because every tick ends quiet. The first commit of a session
is made the same way: the root is made as at a boundary and rounds run until quiet, before any input or physics.

**Restore is a third lifecycle case**, beside making and running. A restored node runs no `init`, no `ready` and no
`body`: its record and its body come from the checkpoint. Restore checks that every path resolves through the scene
definitions, that every state decodes by its schema and that every timer names a handler, and fails with
`InvalidCheckpoint` otherwise. Part and slot names are therefore part of the save format.

There is no exit hook. Freeing a node removes its record, its subtree, its bodies, its timers and the mail addressed
to it, and that is all it does. A node that has something to say before it goes says it with `emit`.

## Looks, cues and stages

A simulation node does not draw. What a kind looks like is said once per renderer:

```ts
export const CarLook = Canvas.look(Car, (h, { shared }) => [
  h.rect("chassis", box(2.4, 1.3, shared.health < 30 ? "#a33" : "#3a7")),
  shared.boost === "burning" ? h.circle("flame", { x: -1.4, y: 0, radius: 0.4, fill: "#fb3" }) : null
])

export const ArenaStage = Canvas.stage(ArenaScene, {
  size: [1280, 720],
  looks: [CarLook, WheelLook, TurretLook, ShellLook, PickupLook, WreckLook, WallLook, HordeLook, Canvas.unseen(Sensor)],
  cues: [Flash],
  camera({ all, seats }, [width, height]) { /* follow this machine's car */ }
})
```

A look draws one node around its own origin. The stage walks the tree, puts each result under the node's transform,
blends between the last two commits by reference, and draws children after their parent. No view places its children
by hand, and the wheels turn with the car because they are under it in the tree.

A look is bound to the kind, never to a scene. It reads what the kind shares, so one look draws the human's car and
the bot's car, and the same look works on a replica that has no state at all.

A stage must have a look, or `unseen`, for every kind below its scene that has a place in the world. A missing one is
a compile error that names the kinds.

**Sound is a second stage over the same nodes.** A loop is a look: the engine plays for as long as the car's look
returns it, and its rate follows the car's speed. A one-shot is a **cue**: it plays when a node emits a signal, at the
place the node had.

```ts
Sound.cue(Car, Destroyed, h => h.shot("boom", { clip: boom, gain: 0.8 }), { when: "confirmed" })
```

`when: "confirmed"` plays it once, when the tick can no longer be rolled back, so a predicted explosion never sounds
twice. `"predicted"`, the default, plays at once and cuts off if a rollback takes the signal back. A cue is the only
way a signal leaves the simulation other than through the root.

Pixi, Three and Vgpu get the same four functions: `look`, `unseen`, `cue`, `stage`.

## The local tier and sessions

Menus, the match shell and the pause screen are local nodes: the same kinds, scenes, parts, slots, `select`,
`send`, `emit` and `hears`. They add `self.run(effect)` for Effects with declared `services`, and they are never in a
checkpoint.

A session is a selected slot of a local node. `select` says whether it runs, with which props, how it is opened and
whether its clock is stopped:

```ts
state: { paused: Schema.Boolean, seed: Schema.Int },
slots: { arena: Session.slot(ArenaScene, { modes: ["local", "online"] }), pause: Node.each(PauseScene) },
select: ({ props: { game }, state }) => ({
  arena: {
    props: { bots: game.room === null ? 3 : 0, drones: game.drones },
    session: game.room === null ? Session.local({ seats: 1, seed: state.seed }) : Session.online({ room: game.room, seats: 1 }),
    frozen: state.paused && game.room === null
  },
  pause: state.paused && {}
}),
press: { Pause(self) { self.state.paused = true } }
```

"Paused" is one boolean. The pause screen exists while it is true, and in a local game the clock is stopped while it
is true, so neither can drift from the other. An online match shows the screen and keeps running.

**Only input goes down.** A local node has no way to send a message into a simulation: the handle it gets to a
session has no `send`, and `self.all(Car)` does not accept a simulation kind. Three things come up:

- What the root of the simulation emits is heard by the node that holds the slot, once the tick is confirmed.
- `self.slots.arena.session.confirmed` reads the confirmed commit, for rules of local nodes.
- A page reads the predicted commit to draw.

Pages are HTML views of local scenes, as today, and place their children by hand, because in a document the place is
the layout. The HUD is not a node. It is a few lines of the match page that read the session, as the canvas does:

```ts
const MatchPage = Page.view(MatchScene, ({ main, aside, p, slots, seats }) => {
  const cars = slots.arena.frame?.all(Car) ?? []
  return main.children(
    slots.arena.show(ArenaStage, ArenaSound),
    aside.children(...seats.map(({ player }) => p.key(player).children(/* health of this player's car */))),
    slots.pause(PausePage)
  )
})
```

## Tools

- **Story** runs a simulation scene headless with the kernel a session uses: `hold` and `press` input, `join` and
  `leave` members, `run`, `until`, read by kind, `heard` signals, `checkpoint` and `restore`. `Story.alone` runs one
  scene with stubs for the kinds it needs above it, so a turret is tested without a car.
- **Replica** sends chosen kinds as others may read them: their props, what they share, their pose and the signals
  they emit. Each already has a schema on the kind, so a replica needs no second schema, and looks and cues are meant
  to draw it unchanged.
- **Replay, Save, Inspector, SessionHost, Policy** keep their roles. They read commits, and a commit is still a value.
  The inspector shows the tree by path.

## What it costs

Two benchmarks are in `bench/`. Both ran on this branch with Node 22.

`today.ts` is the kernel as it is: 1,000 child scenes cost about 5.3 ms per tick to step and about 19.8 ms when each
also emits on every fourth tick. Four runs gave 4.8 to 5.6 ms and 19.2 to 20.4 ms. One run under load gave 6.2 and
27.5 ms.

`node-table.mjs` is a prototype of the proposed data structures, not a kernel. It has structure in typed-array
columns, one state object per node, a liveness bitset per scene, paths resolved through one map, mail bucketed by
recipient, spawn and free at round boundaries, commits, and restore.

Read it as a floor, because it leaves out a lot:

- It has no schemas, input, physics, parts, `ready`, `select` or `share`.
- It delivers mail and makes nodes in the order asked, not oldest first, and keeps no list per kind.
- A commit shares the columns until the next change of structure and then copies them whole. There are no chunks.
- Every round that changed something copies one array of pointers, one per node.
- Restore rebuilds the path map over all live nodes.
- The rollback row re-runs eight ticks without committing each of them, which a session would do.

| Workload | Nodes | Per tick | Per node |
|---|---|---|---|
| Every node steps and reads its parent | 1,000 | 0.033 ms | 0.03 µs |
| The same | 10,000 | 0.61 ms | 0.06 µs |
| Also mail by reference from one in four | 1,000 | 0.050 ms | 0.05 µs |
| The same | 10,000 | 0.86 ms | 0.09 µs |
| 250 spawns and 250 frees per tick | 6,251 | 0.34 ms | 0.05 µs |
| The same, rolled back eight ticks every frame | 6,251 | 3.3 ms per frame | |

A second set of five runs reproduced these numbers on quiet runs and was up to 1.8 times higher under load.

What the kernel is to be built from. The last column says whether the prototype has it. Where it does not, the row is
design and not measurement:

| Operation | Structure | Intended cost | In the prototype |
|---|---|---|---|
| `step` for every node of a scene | A liveness bitset per scene | The nodes that have a `step` | Yes |
| `send`, `emit` | Mail bucketed by recipient row | The messages sent | Yes, in the order sent |
| `self.parts.x`, `self.above(Kind)` | Offsets fixed when the scene tree is built | Constant | No |
| `self.get(Kind, ref)` | One map from path to row | One lookup | Yes |
| `self.all(Kind)` | A list per kind, in birth order | The nodes of that kind | No |
| `spawn`, `free` | A free list of rows, linked children | The nodes made or freed | Yes |
| `select` | Asked only of nodes whose state or props changed | The children it lists | No |
| Commit | Columns in chunks, copied when written | What the tick changed | Whole columns |
| Rollback | Swap to an older commit, with its path map | The ticks re-run | Rebuilds the map |

Budgets the real kernel has to meet: 1 µs per handler call and 0.5 µs per message in production, which puts 1,000
stepping nodes under 1 ms against 5.3 ms today. The prototype spends 0.03 to 0.06 µs per step, which leaves a factor
of more than fifteen for schemas, input and the construction of `self`.

Not measured, and each is a risk:

- **The horde under rollback.** 2,000 dynamic bodies, their contacts, and up to twelve ticks re-run. This is solver
  cost, not kernel cost, and it decides whether the horde mode can be offered online.
- **Schema checks at commit.** Today's kernel checks what a tick changed. The same policy applies, and its cost on
  hundreds of changed nodes per tick is not known.
- **`share` and `select`.** Both are computed on demand and cached for a round. A `share` that is read by many and
  changes every tick is recomputed every round.
- **Type-checking.** The sketch costs 1.3 million instantiations and 1.7 s. A game ten times the size of Scrapyard
  should be checked before the types are frozen.

## Migration

The alpha allows breaking changes, so the old API is removed at the end. The order is chosen so that the riskiest
claims are tested first and every stage is useful alone.

| Stage | What lands | Gate |
|---|---|---|
| 0 | Under today's API: path identity, a parent and child index, mail bucketed by recipient | `bench/today.ts 1000 emit` under 3 ms, from 19.8 ms. All tests pass. |
| 1 | The reference model of the new tick, in `test/scene-kernel-model`: rounds, boundaries, spawn, free, select, references | Property tests: rollback equals replay, restore equals continue, reverse order equals forward |
| 2 | The node table kernel behind `Node`: kinds, scenes, parts, both slot modes, `send`, `emit`, `hears`, `needs`, timers | Conforms to the model. 1,000 stepping nodes under 1 ms. |
| 3 | `BaseRuntime`, `Node2D`, `World2D`, bodies, areas, typed contacts, `Swarm2D` | Physics determinism tests. The horde under rollback is measured. |
| 4 | Looks, cues and stages for Canvas, then Pixi, Three and Vgpu. The sound stage. | The renderer tests, ported |
| 5 | Local nodes, `Session.slot`, pages, capture | The session and local sabotage scripts, ported |
| 6 | Story, Replay, Save, Inspector, Replica, SessionHost, Policy | Their tests, ported |
| 7 | Fixtures and Ion Rush ported, 3D bases, docs and the skill rewritten, the old `Scene` API deleted | `pnpm test` |

Stage 0 is worth doing whatever happens to the rest. It fixes the quadratic emit for games on today's API.

Stage 3 needs one change in the Rapier adapter. It turns collision events on for every collider
(`packages/rapier/src/2d/internal/bodies.ts`) and reports a `stay` for every active pair each tick
(`packages/rapier/src/internal/contacts.ts`). With typed `meets`, a pair nobody listed should cost no event.

## What is left out, and why

- **Scene inheritance.** A scene is composed from parts. Two scenes that share behavior share a function, as
  Scrapyard's two drivers do.
- **Reparenting.** A node's path is its identity. Moving it would change every reference to it. Free it and spawn
  another.
- **An exit hook.** See "Identity, commits and restore".
- **Signals to arbitrary listeners.** A signal goes to the parent. Anything wider is `needs` and `above`, which the
  types can check.
- **Reading another node's state.** Share it.
- **Riders**, local nodes mounted on each simulation node. Cues cover one-shot effects, and pages cover the HUD.
  They can be added later without changing anything here.

## Drawbacks

- **Rounds must be understood.** A conversation costs a round per hop, and what you read of others is one round old.
  This is true today as well, and the limit of 64 rounds stays.
- **The tree is no longer a pure function of models.** Spawn slots are state that handlers change. One mode per slot
  keeps the two ideas apart, but there are now two.
- **Kind names are global in a tree.** `hears`, looks and references go by name. Two kinds with one name is an error
  when the tree is built.
- **Private state costs a `share`.** Where state and shared value are the same, that is a line of boilerplate.
- **References are strings.** They are larger than integers in state and on the wire.
- **`init` and `select` must stay outside conditional types** in the scene options. Inside one, TypeScript loses the
  contextual type and reads `init: () => ({ boost: "ready" })` as a string. The sketch documents the workaround where
  it is used.

## Open questions

1. **Joints.** The library has them, and this design does not yet say how one body is joined to another. The likely
   answer is a `Joint2D` base whose scene names two bodies among its relatives.
2. **Compound colliders.** One collider per body stays, so a wheel cannot be a second collider of the chassis.
3. **Incremental structure.** Spawning at every round boundary needs the indexes to update in place. The prototype
   does this. If the real kernel cannot hold the budget, nodes are made at the end of the tick and mail to them is
   held in the commit.
4. **Swarm rows between rounds.** A swarm follows the rules of the tick: others read its rows as the round began,
   rows are added and removed at the boundary, and removing a row twice in one round removes it once. Doing that for
   2,000 rows without copying columns every round needs a design. Buffering the owner's writes is the likely answer.
5. **Schema checks in production.** What a shipped session checks is a policy decision that this RFC does not make.
6. **Save compatibility.** Part and slot names are in the save format. Whether to offer aliases for renamed ones is
   undecided.
7. **3D.** The bases here are 2D. Ion Rush needs `Node3D` and the 3D bodies, defined through the same interface.
8. **Replica.** It is specified only as "chosen kinds, as others may read them". Interest management and packing are
   not designed.
9. **The tick half of a base.** `BaseRuntime` in the sketch covers one node. The hooks a world needs in a tick are not
   declared: apply intents, step, report contacts, save and restore.
