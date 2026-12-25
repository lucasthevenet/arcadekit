# RFC: a component names the systems that drive it

Status: proposal. Written against ArcadeKit `9ab6c54`. The prototype in this folder is throwaway code that supports the claims.

**Goal.** A game author defines a behavior once, configures it on several entity types, and learns before play when its rule cannot run.

## Decision

Keep the ECS, the scene and the prefab. A behavior is a component plus the systems that act on it, in one module. Add one option to components.

```ts
// Proposed: the third argument. Everything else exists today.
export const Spin = Component.struct("Spin", { rate: Field.i32() }, { drivenBy: (): System.System[] => [Rotate] })
```

`drivenBy` turns two silent failures into errors.

| Mistake | Today | Proposed |
| --- | --- | --- |
| The world registers `Spin` and does not schedule `Rotate` | The coin never turns | `World.define` throws `Spin is driven by Rotate, which this world does not schedule` |
| A prefab has `Spin` and lacks `Heading`, which `Rotate` also needs | The key never turns, although `Rotate` runs | `Prefab.make` throws `Key has Spin, but Rotate visits only entities with Heading` |

Both errors appear where the world and the prefab are made, which is normally when the module loads. A component without `drivenBy` stays legal, and nothing new checks it.

The world checks the list that the author wrote. It does not collect systems from prefabs. The list in `world.ts` stays the one place that shows what runs. Collecting could be added later, because it would only turn errors into working programs. Going the other way would break games.

The prototype adds 45 lines to four engine files and removes 10. It adds no `Behavior` type, no registry and no second spawn path.

### What an agent learns from an entity definition

```ts
export const Turret = Prefab.make("Turret", { at: Position, gun: Gun, heat: Heat })
```

| Question | Where the answer is |
| --- | --- |
| What does it do? | The keys name its behaviors. `drivenBy` on each component leads to the rules. |
| How do I change one instance? | The value at `world.spawn(Turret, { heat: cold(20), ... })`. The compiler requires every field. |
| What does the behavior require? | The query of the driving system, in the same module as the component. |
| Where does its rule run? | The `phase` of that system. The order inside a phase is in `ArenaWorld.plan`. |

The answers are one jump from the prefab. They are not in the prefab itself.

`drivenBy` does not list every rule that visits an entity. `Move` moves anything with `Position` and `Velocity`, for example. The full answer comes from comparing the prefab with the queries in `world.plan`. That works **today, without this proposal**. The 22 lines of `game/describe.ts` print it.

```text
Turret (Position, Gun, Heat)
  gameplay: Shoot writes Gun, Heat
  cleanup: Overheat writes Heat
Sign (Position, Heading)
```

## Evidence

### Eight programs in nine designs

`compare/matrix.ts` writes each program, type checks it and runs it. The designs are described under [Alternatives](#alternatives). "Silent" means that the program type checks, starts, runs three ticks and never turns the coin.

| Program | 1a lists | 1b plugin | 2a prefab collects | 2b prefab requires | 3 behavior | 1a, 1b, 2a or 3 with `drivenBy` |
| --- | --- | --- | --- | --- | --- | --- |
| Correct | works | works | works | works | works | works |
| Component registered, rule left out | **silent** | **silent** | **silent** | assembly | **silent** | assembly |
| Component attached later, rule left out | **silent** | **silent** | **silent** | **silent** | **silent** | assembly |
| Entity lacks `Heading` | **silent** | **silent** | prefab load | assembly | **silent** | prefab load |
| Nothing registered | compiler | compiler | compiler | compiler | compiler | compiler |
| `rate` left out at spawn | compiler | compiler | compiler | compiler | compiler | compiler |
| Second writer without an order | assembly | assembly | assembly | assembly | assembly | assembly |
| A different system that is also named `Rotate` | **silent** | not run | not run | not run | not run | assembly (run for 1a) |

The last column is the finding. **Once the component names its systems, all four designs catch the same mistakes.** The requirement belongs on the component. How a game packages a behavior is then a matter of convenience.

The second and fifth rows belong together. An agent that registers nothing gets a compile error saying that `Spin` is not in the world. The obvious fix is to add `Spin` to `components`. The error disappears and the coin stays frozen. The second row makes that wrong fix by hand in 1a, 1b and 3. In 2a it uses a plain prefab, because a contribution cannot lose its rule.

### Six fresh agents added overheating

Two agents got the current engine and four got a prototype. Of those four, the first two got an earlier version, which took system names as strings and checked entities at their first spawn. The last two got the version in this RFC. All six had the same brief and their own copy of the game. The brief did not mention `drivenBy`, although the prototype games use it.

**All six finished correctly without changing the engine.** I reran the type check and the tests of each. `drivenBy` did not make a visible difference to a first attempt. With so few runs a small difference would not show.

The difference appears when the next author makes a mistake. I made the same two mistakes in all six results.

| Mistake | Current engine, 2 runs | Prototypes, 4 runs |
| --- | --- | --- |
| `Overheat` missing from the arena's world | Starts. The agent's own tests fail in both. | Refused at assembly in all four |
| A new cannon with `Gun` and no `Heat` | Starts, and **all 8 tests pass in both**. The cannon never fires. | Refused in all four, at its first spawn or at its prefab |

The prefab check is therefore the more valuable half. A good test suite finds the first mistake. It does not find an entity that nobody wrote a test for.

Two of the four prototype results contain a bug that no check finds. Their boost and gun rules each assign the same flag on `Heat`, so the later one erases the earlier. A car with a gun never heats from boosting. Neither run on the current engine has this bug. `drivenBy` says that a rule runs. It says nothing about whether two rules cooperate.

## The design

### Project tree

```text
game/
  src/
    behaviors/  body.ts       Velocity      Move        and Position, Heading as passive data
                spin.ts       Spin          Rotate
                drive.ts      Engine        Accelerate  and Intent as passive data
                boost.ts      Boost         ApplyBoost
                drivers.ts    Pilot, Bot    ReadWheel, ChaseCoin, and the Wheel controls
                collect.ts    Worth, Wallet Collect     and the CoinTaken message
                heat.ts       Heat          Overheat
                gun.ts        Gun           Shoot
    entities/   items.ts, cars.ts, turret.ts            prefabs and starting values
    world.ts                                            every component and system that runs
    Arena.ts                                            input, match rules and the first spawns
  test/         arena.test.ts, heat.test.ts
```

Entities import behaviors. The world imports behaviors. The scene imports entities and the world.

### Schedule

This is the order in `ArenaWorld.plan`.

| Phase | System | Writes |
| --- | --- | --- |
| input | `ReadWheel` | `Intent` |
| decisions | `ChaseCoin` | `Intent` |
| intent | `ApplyBoost` | `Intent`, `Boost`, `Heat` |
| motion | `Rotate` | `Heading` |
| motion | `Accelerate`, before `Move` | `Velocity` |
| motion | `Move` | `Position` |
| gameplay | `Collect` | `Wallet`, and it despawns coins |
| gameplay | `Shoot` | `Gun`, `Heat` |
| cleanup | `Overheat` | `Heat` |

### Rules

**Identity.** The component is the behavior. Its name is unique in a world and already identifies its column in a save. `drivenBy` holds the systems themselves, so a rename or a typo is a compile error. The world matches them by name, because `System.after(...)` returns a copy.

**Two details of the syntax.** `drivenBy` is a function because the system reads the component and must be created after it. The return type is required. Without it TypeScript reports a circular definition (TS7022).

**Dependency checks.** Each check runs at the earliest point that has the facts.

| Point | What is refused | Status |
| --- | --- | --- |
| Compiler | A spawn whose component is not in the world, or whose value is missing | Exists |
| `Prefab.make` | A component that no driving system can reach on this entity | **Proposed** |
| `World.define` | A system whose component is not registered, or writers without an order | Exists |
| `World.define` | A component whose driving system is not scheduled, or does not read it | **Proposed** |
| `Contract.logic` | A system that reads an action or emits a message the scene does not list | Exists |

The prefab check looks at the queries that mention the component. It passes if one query of one driving system fits. This allows one component with a different rule per entity type. It ignores missing tags and `without`, because a tag often arrives later. A missing data component is refused even if the game would attach it later. The author then attaches both together or puts both in the prefab.

**State ownership.** Parameters and state are fields on the entity. `Boost { gain, fuel }` holds one of each. Match-wide state stays in the scene's model.

**Serialization.** `drivenBy` is not part of a save. A save made without the option opens in a world that has it. Adding a behavior changes the layout, so an older save is refused with `World layout or version mismatch`, as today.

**Phases.** A rule that several behaviors feed belongs in a later phase than its feeders. All six agents put `Overheat` in `cleanup`. Naming the feeders in `after` would throw in a world that has only turrets.

**Attach, detach and several instances.** `attach` and `detach` keep their meaning and need no hooks. An entity has at most one component of each kind. A tank with two guns is a tank and two gun entities joined by a relation. I did not build that case.

**The AI `Behavior` export.** It keeps its name and its job, which is to decide one step for one entity. Its state is a component like any other: `Component.value("Brain", patrol.schema, { drivenBy: (): System.System[] => [Think] })`. A second export called `Behavior` would confuse the two.

**Tooling.** The prefab, `drivenBy` and `world.plan` are public data. An inspector could show the output of `describe.ts`, and a linter could ask for `drivenBy` on a component that only one system reads.

## The four cases

### Coin and key

Before, neither item turns. The agent writes one module.

```ts
// behaviors/spin.ts, new
export const Spin = Component.struct("Spin", { rate: Field.i32() }, { drivenBy: (): System.System[] => [Rotate] })

export const Rotate = System.define("Rotate", {
  phase: Phase.motion,
  query: Query.make({ read: { spin: Spin }, write: { heading: Heading } })
}).make(({ rows }) => {
  rows.forEach(({ spin, heading }) => { heading.degrees = (heading.degrees + spin.rate) % 360 })
})
```

Then it edits the prefabs, the world and the spawns.

```diff
 // entities/items.ts
-export const Coin = Prefab.make("Coin", { at: Position, heading: Heading, worth: Worth })
-export const Key = Prefab.make("Key", { at: Position, heading: Heading })
+export const Coin = Prefab.make("Coin", { at: Position, heading: Heading, spin: Spin, worth: Worth })
+export const Key = Prefab.make("Key", { at: Position, heading: Heading, spin: Spin })
 export const Sign = Prefab.make("Sign", { at: Position, heading: Heading })

 // world.ts
-  components: [Position, Heading, Worth, Wallet],
-  systems: [Collect]
+  components: [Position, Heading, Worth, Wallet, Spin],
+  systems: [Collect, Rotate]

 // Arena.ts
-world.spawn(Key, { at: { x: 3 }, heading: { degrees: 0 } })
+world.spawn(Key, { at: { x: 3 }, heading: { degrees: 0 }, spin: { rate: 7 } })
```

After three ticks two coins, a key and a sign read 6°, 15°, 21° and 11°. `Rotate` is in the schedule once.

### Car and bot

`Intent` is what a driver asks for. `ReadWheel` writes it for a `Pilot`, and `ChaseCoin` writes it for a `Bot`. No later system knows which one did. To give both cars boost, the agent adds `behaviors/boost.ts` and one key to the layout that they share.

```ts
// behaviors/boost.ts, new
export const Boost = Component.struct("Boost", { gain: Field.f64(), fuel: Field.u16() }, {
  drivenBy: (): System.System[] => [ApplyBoost]
})

export const ApplyBoost = System.define("ApplyBoost", {
  phase: Phase.intent,
  query: Query.make({ write: { intent: Intent, boost: Boost } })
}).make(({ rows }) => {
  rows.forEach(({ intent, boost }) => {
    if (!intent.boost || boost.fuel === 0) return
    boost.fuel--
    intent.throttle *= boost.gain
  })
})
```

```diff
 // entities/cars.ts
-const car = { at: Position, velocity: Velocity, intent: Intent, engine: Engine, wallet: Wallet }
+const car = { at: Position, velocity: Velocity, intent: Intent, engine: Engine, boost: Boost, wallet: Wallet }
 export const PlayerCar = Prefab.make("PlayerCar", { ...car, pilot: Pilot })
 export const BotCar = Prefab.make("BotCar", { ...car, bot: Bot })
```

The starting values in `parked` gain a `boost`, and `world.ts` gains `Boost` and `ApplyBoost`. On the first tick both cars boost, with throttles of 2 and -2. The boost changes the intent in the `intent` phase, and `Accelerate` reads it in `motion`.

`Accelerate` owns `Velocity`. A second writer in the same phase is refused with `Unordered writes to Velocity by Accelerate and Wind`. The author then has to choose an order.

```ts
Wind.pipe(System.after("Accelerate"), System.before("Move"))
```

The engine checks order within one phase only. Two writers in different phases are legal, and the later phase wins.

Input stays explicit. The scene lists `input: Wheel`, or `Contract.logic` throws `The scene does not list Wheel.Throttle, which ReadWheel reads`. The match rules stay in the scene.

### Two players and one coin

The obvious first version loops over players. A despawned coin still matches until the phase ends, so the second player finds it too. The second `despawn` then fails the tick with `Stale or foreign entity`. If the author guards only the despawn, both players are paid. `Collect` loops over coins and picks one winner for each.

```diff
-queries.collectors.forEach(player => {
-  queries.coins.forEach(coin => { if (inReach(player, coin)) { pay(player, coin); despawn(coin.entity) } })
-})
+queries.coins.forEach(({ entity: coin, at, worth }) => {
+  let winner = -1, best = Infinity
+  queries.collectors.forEach(({ entity, at: from, wallet }) => {
+    const gap = Math.abs(from.x - at.x)
+    if (gap > wallet.reach || gap >= best) return
+    best = gap
+    winner = entity.index
+  })
+  if (winner < 0) return
+  queries.collectors.forEach(({ entity, wallet }) => { if (entity.index === winner) wallet.points += worth.points })
+  emit(new CoinTaken({ coin: `${coin.index}:${coin.generation}`, by: winner, points: worth.points }))
+  despawn(coin)
+})
```

The nearest player wins, then the lowest entity index. With two players at the same distance the wallets read 5 and 0. A restore from before the claim repeats the same state and the same single message.

This rule reads two collections and writes one outcome. It is the reason a behavior is not a callback on one entity. The rule belongs to neither the coin nor the player, so `Worth` and `Wallet` both name `Collect`.

Three layers prevent duplicate effects.

1. **One reward.** The loop above pays once per coin.
2. **One chime.** A local scene handles `CoinTaken` under `on`, and it hears confirmed messages only. In an online test the page predicted that it had won a coin the rival had taken. The prediction showed 5 and 0, then corrected to 0 and 5. The chime played once, for the rival.
3. **One durable award.** For a result outside the match, `Policy.onConfirmed` commits to an `Outbox` under a stable key. Use the match ID and `coin` as the key. This layer exists today, and I did not run it for this RFC.

Sound and visuals live in the local scene, so replacing them does not touch `Collect`.

### Overheating, by a fresh agent

This is what one of the six agents wrote, with its comments removed. The game in the prototype uses it.

```ts
// behaviors/heat.ts, new
export const Heat = Component.struct("Heat", {
  value: Field.u16(), limit: Field.u16(), working: Field.u8(), overheated: Field.u8()
}, { drivenBy: (): System.System[] => [Overheat] })

export const Overheat = System.define("Overheat", {
  phase: Phase.cleanup,
  query: Query.make({ write: { heat: Heat } })
}).make(({ rows }) => {
  rows.forEach(({ heat }) => {
    if (heat.working) heat.value++
    else if (heat.value > 0) heat.value--
    if (heat.value >= heat.limit) heat.overheated = 1
    else if (heat.value * 2 <= heat.limit) heat.overheated = 0
    heat.working = 0
  })
})
```

```diff
 // behaviors/boost.ts
-  query: Query.make({ write: { intent: Intent, boost: Boost } })
+  query: Query.make({ write: { intent: Intent, boost: Boost, heat: Heat } })
-  rows.forEach(({ intent, boost }) => {
-    if (!intent.boost || boost.fuel === 0) return
+  rows.forEach(({ intent, boost, heat }) => {
+    if (!intent.boost || boost.fuel === 0 || heat.overheated) return
     boost.fuel--
     intent.throttle *= boost.gain
+    heat.working = 1
```

```ts
// test/heat.test.ts, the smallest scene that overheats a turret
const Range = Scene.simulation({
  name: "Range", input: Wheel, world: World.define({ components: [Position, Gun, Heat], systems: [Shoot, Overheat] })
})
```

It wrote four files, one of them tests, and edited five. Its six tests cover the limit and cooling, two turrets with separate limits, a restore during a cooldown, cars with and without fuel, and the arena. I added a seventh, in which a car has both a gun and a boost. The same case exposes the shared flag bug in the two results that have it.

The change to `ApplyBoost` shows why the prefab check matters. From that edit on, any entity with `Boost` and no `Heat` stops boosting. Today nothing reports it.

## Alternatives

All of them use the same `Rotate`, the same scene and the same `world.spawn`. "Edits" counts the places outside the behavior's own module that change when an existing prefab gets a new behavior. Every design also needs the starting value at the spawn.

| Design | Edits | Catches alone | Main weakness |
| --- | --- | --- | --- |
| 1a. Lists | 3 | Compiler and write order only | Both mistakes are silent |
| 1b. Plugin | 2 | Same as 1a | Registering the component by hand is silent |
| 2a. Prefab collects | 1 | A missing `Heading` | `world.ts` no longer shows what runs, and a plain prefab bypasses it |
| 2b. Prefab requires | 4 | Both mistakes, for prefabs that declare it | Repeated on every prefab, and `attach` bypasses it |
| 3. Behavior declaration | 2 | Same as 1a | A second way to define a component |
| **1a with `drivenBy`** | 3 | Both mistakes | One more line per behavior |

### 1. Conventions only

```ts
// 1a, today
Prefab.make("Coin", { heading: Heading, spin: Spin })
World.define({ components: [Heading, Spin], systems: [Rotate] })
Scene.simulation({ name: "Lab", world })

// 1b, today. The prefab and the scene do not change.
const body = Plugin.define({ id: "body", version: 1, components: [Heading] })
const spin = Plugin.define({ id: "spin", version: 1, requires: { body: 1 }, components: [Spin], systems: [Rotate] })
Plugin.assemble([body, spin]).world
```

A plugin installs both halves together, and a missing plugin is a compile error at the spawn. The gap is the obvious wrong fix described above. Two plugins that both list `Heading` fail with `Duplicate component name`, so shared data needs its own plugin. Plugins stay the right tool for packages, and `drivenBy` works inside them.

### 2. Prefab composition

```ts
// 2a. Hypothetical `contribute`, `compose` and `worldOf`, 26 lines of user code
const spinning = contribute({ spin: Spin }, [Rotate])
const Coin = compose("Coin", { heading: Heading }, spinning)
worldOf({ prefabs: [Coin] })

// 2b. Hypothetical `requiring` and `checked`
const Coin = requiring("Coin", { heading: Heading, spin: Spin }, ["Rotate"])
checked({ prefabs: [Coin], components: [Heading, Spin], systems: [Rotate] })
```

Collecting needs the fewest edits. The cost is that the author must run `plan` to see what the world does. Both forms keep the existing spawn path, and through that path the silent failures remain. Collecting is a convenience that a game can write itself. It is not a safety check.

### 3. A separate behavior declaration

```ts
// Hypothetical `behavior` and `from`
const spin = behavior("Spin", {
  fields: { rate: Field.i32() },
  rules: Spin => [System.define("Rotate", { /* reads Spin, writes Heading */ }).make(/* ... */)]
})
const Coin = Prefab.make("Coin", { heading: Heading, spin: spin.component })
from(spin)
```

This is the nicest to write. It can derive `drivenBy`, so the author cannot forget it and annotates nothing. That is its real advantage over the proposal. It handles one case worse than plain components. `Collect` drives both `Worth` and `Wallet`, and a rule nested in one behavior cannot belong to two.

It would earn its place if attaching or removing a behavior needed hooks, or if one entity needed several instances. Neither came up in the four cases. It could be added later as a helper on top of `drivenBy`.

### Challenging the baseline

I looked for a case that the ECS or the scene handles poorly and found none here. `Collect` is an argument for systems over behavior objects. The friction that did appear is in registration.

## Reasons to reject this

- **It did not help a first attempt.** Six of six agents succeeded, two of them without it. If later runs agree, it is worth only what it saves the next author.
- **The author must remember it.** Without `drivenBy` every silent failure in the matrix is back. A behavior declaration would not have this weakness.
- **It refuses some programs that work.** A prefab with `Spin` that gets its `Heading` from an `attach` after the spawn turns correctly today. With `drivenBy` it throws. The author has to change the prefab, or attach both together.
- **The syntax is awkward.** `(): System.System[] => [Rotate]` is hard to guess. A prefab made above the system in the same file throws `Cannot access 'Rotate' before initialization`. The Ferry example in the agent skill has that order today.
- **It makes small worlds larger.** `Coin` carries `Worth`, so a test world for spinning coins must also schedule `Collect` and list `CoinTaken`.
- **It misses real failures.** These stay silent:
  - `Spin` attached at runtime to an entity without `Heading`, or `Heading` detached later
  - a system with a second query that only counts the component, because that query fits
  - a gate tag that never arrives
  - `Heat` on an entity that nothing heats, or `Intent` that nobody writes
  - an old save that already holds a broken entity

My answer to the second point is that one option sits next to the fields it describes and is written once per behavior. The omission it guards against can happen in every world and every prefab. My answer to the third is that a prefab should say what its entity needs. If game authors disagree, drop the prefab check and keep the world check.

## Testing a behavior alone

1. Make a prefab with the component and the data its system needs. `Prefab.make` names what is missing.
2. Define a world with those components and the systems in `drivenBy`. `World.define` names what is missing.
3. Run it with `Story.simulate`. Tick to the boundary, one past it, and through a checkpoint.
4. If two behaviors feed the same component, test an entity that has both. No check covers this.

## Migration

Existing scenes, prefabs and saves need no change.

1. Ship the option and the world check.
2. Ship the prefab check as a separate change, so that it can be reverted alone.
3. Update the ECS guide and the agent skill with one rule: when a component means nothing without a system, name the system. Move the Ferry prefab below its system.
4. Add `drivenBy` to one component at a time. A world that was already broken fails when it loads, and the message names the system. So does a prefab that relied on a later `attach`.

All 936 existing unit tests pass with both checks, and so does the new online test. The browser and end-to-end suites were not run.

## First experiment that could falsify this

The six runs above did not show a benefit on a first attempt. The next test should make a failure more likely.

**Setup.** Ten fresh agents per engine, on a smaller model. The game has about 30 systems. Agents see only the installed package and its types, because the agents here learned the rules by reading the engine source. The task is to add two entity types that reuse existing behaviors.

**Measure.** Count the results that contain an entity whose behavior never runs.

**Reject the proposal** if at most one of the ten results on the current engine has that failure. Reject the prefab check alone if any agent removes a correct `drivenBy` to get past it.

## Out of scope

- An `after` that throws when the named system is absent. The agents worked around this, so it deserves its own proposal.
- Default values for prefabs. A function such as `parked(x)` covers them today.
- Assets, deployment and visual tooling.

## Reproduce

[`prototype.patch`](./prototype.patch) holds the engine change, the game, its tests and the comparison. Run these at the root of a clean checkout of this branch, which starts at `9ab6c54`.

```bash
git apply rfcs/entity-behavior/prototype.patch
```

```bash
pnpm install --frozen-lockfile && pnpm run build
```

```bash
npx tsc -p game && npx vitest run --root game
```

```bash
node compare/matrix.ts
```

| Command | What it shows |
| --- | --- |
| `node compare/edges.ts` | What the prefab check refuses, allows and misses, and the AI state |
| `node compare/compat.ts` | Saves, write order, and the error for each missing system |
| `node game/describe.ts` | What each entity does, and the schedule |
| `npx vitest run --project unit test/behavior-confirmed.test.ts` | The online coin |

The patch does not hold the agents' working copies, except for the overheating code shown above.
