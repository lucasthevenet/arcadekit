# How this design was chosen

The design in `README.md` was not written in one pass. Three complete designs were written independently against the
same brief, a separate reviewer scored them against a rubric the authors had not seen, one was picked as the base,
and the best ideas of the other two were folded into it by hand. This note records what came from where, so that a
later reader can tell which decisions were contested.

## The brief

Each design had to deliver the same three things: a design document, the API as type-checked declarations, and one
reference game written against it. The game was Scrapyard: two to eight cars with wheels, a turret, a sensor, health
and a boost; shells that remember who fired them; pickups; wrecks; respawn; a match that ends at five kills; a title,
pause, HUD and results around a local or online session; a camera and an engine sound that follow this machine's car;
and a horde mode with 2,000 drones.

The rubric had six criteria, each scored 1 to 5:

1. The entity is one thing: a car reads as one definition.
2. One owner, one way: each piece of state has one owner and each task has one way to do it.
3. Determinism is concrete: the tick, identity, restore and rollback are specified, not promised.
4. It scales, with a cost model.
5. Typed, and callers know least.
6. It is a foundation that can be built in stages.

## The three designs

| | A | B | C |
|---|---|---|---|
| Vocabulary | Scene, contract, logic | Kind, scene | Scene, contract, logic |
| Children | Parts, slots and state-derived children | Parts and slots | One map with three modes: part, each, many |
| Handlers | Statements, `$.set(patch)` | Statements, assign to `self.state` | Statements, `$.set(whole state)` |
| Signals | Bubble to every ancestor, by tag | One hop, by kind of child | One hop, by slot |
| Far communication | Nearest ancestor by contract | `needs` and `above` | `uses`, then send or read by contract |
| State | Public to any holder of a reference | Private, with `shares` | Private, with `shares` |
| References | Path with serials | Path with serials | Index and generation |
| Spawned nodes exist | At the end of the tick | At the next round | At the end of the tick |
| Contacts | Same tick, one hook | Same tick, typed by kind | Next tick, one hook |
| Capabilities | Fields on the contract | One base per kind, behind an interface | Three fixed kinds |
| Crowd | ECS systems and a mailbox | A swarm node | ECS systems and tags |
| Local and simulation | Signals cross once confirmed | Riders on simulation nodes | Stages over the simulation, and cues |
| Cost evidence | Projections | A table and prototype numbers | Data structures and a runnable prototype |

All three type-checked, and none dropped out.

**What all three agreed on without being told.** The tree is immutable records, not objects, so rollback stays free.
Children are fixed parts plus spawned nodes. References are typed, serializable and deterministic. Handlers are
statements that return nothing: all three dropped the transition chain. Reads are as of the start of the round, and
order independence is kept. The bodies of nodes are rows of one physics world. Looks are per kind and a stage composes
them by walking the tree. Sound loops are looks. There is no exit hook, no reparenting and no scene inheritance.
Agreement among independent designs is the strongest evidence in this note.

## The verdict

| Criterion | A | B | C |
|---|---|---|---|
| The entity is one thing | 4 | 4 | 3 |
| One owner, one way | 3 | 5 | 4 |
| Determinism is concrete | 4 | 4 | 3 |
| It scales, with a cost model | 3 | 4 | 5 |
| Typed, and callers know least | 3 | 5 | 4 |
| Buildable foundation | 5 | 4 | 3 |
| Total | 22 | 26 | 22 |

Those are the reviewer's scores. My own reading had B at 26 and C slightly ahead of it. The reviewer found three
things in C that I had under-weighted: its local nodes could not use Effect services as typed, its proximity sensor
reported its own car so its bot never hunted, and its views read private state. With placeholder references and
contacts a tick late on top, **B is the base**. Its gaps were additive. The gaps of A (bubbling signals, public state)
and of C (references, view binding) were in the core contract.

The reviewer and the authors of the three designs were all instances of one model family. A reviewer from another
vendor would have been a stronger check, and none was available.

## What was grafted onto B

| Graft | From | What it replaced in B |
|---|---|---|
| Selected slots: `Node.each` and `select`, one mode per slot | C, with A's lighter return form | Roster hooks, screens cleared by hand, walls listed as parts |
| `shares` as a schema on the kind, computed by `share` in the scene from state, parts and pose | C | `shares` as a function of state alone, which forced the car to mirror its sensor |
| The node table, bitset dispatch, bucketed mail, and a runnable prototype | C | "A dense array and an index", with numbers from a prototype that was not kept |
| An area is a shape and lists what is inside it | A | `Body.fixed` for a sensor, and a hand-kept list in state |
| Stage 0: fix identity, topology and mail under today's API, with a benchmark gate | A | Building the whole new kernel beside the old one first |
| Cues with `when: "predicted" \| "confirmed"` | C | The `CarCues` rider |
| The HUD as part of a page that reads the session | A | The `Hud` rider |
| The driver owns its car slot, so "my car" is a fact of the tree | C | A stored reference, and `Seated` and `CarLost` messages |
| Type-equality assertions | C | Nothing. They were added beside the misuse file. |
| Sessions follow state through `select`, with `frozen` | A and C | `open`, `close` and `freeze` calls |

Four changes came from writing the final sketch, not from any candidate:

- State moved from the kind to the scene. A kind is now only what others may know.
- `select` became one function for all selected slots, as today's `children` is. One function per slot lost its
  contextual type when it took no arguments.
- A reference is written one way, `Node.ref("Car")`. A `Car.ref` beside it could not be used by a message declared
  before the kind, or by a kind that refers to itself.
- `Selection` refuses a spawn slot by name, so the two slot modes cannot be mixed up silently.

Three holes in B were closed: a local node could reach `send` on a simulation through the first node of a session
slot; parts could be a function of props, which made inference depend on property order; and the reference game's
main test spawned a shell by hand instead of firing through input.

## What was rejected

- **Bubbling signals (A).** A reusable part such as `Health` would be heard by every ancestor that has a health part
  of its own, and a match could couple to the insides of a car.
- **Public state (A).** Every holder of a reference could depend on a car's internals.
- **Index and generation references with placeholders (C).** `spawn` returned a placeholder that the kernel had to
  find and replace in state, messages and props. A path is final the moment it is made.
- **Contacts at the start of the next tick (C).** Pending contacts would be in every commit and every hit would show
  a tick late. Today's kernel already delivers them in the tick.
- **Hand-written ECS systems as the main way to make a crowd (A and C).** It keeps the third home this RFC exists to
  remove. It stays as an option on a world.
- **`$.set(whole state)` (C) and `$.set(patch)` (A).** Assignment reads best and costs a one-level draft.
- **A computed transform (C).** It has one owner, but so does a stored one, and stored is what Godot users expect.
- **Riders (B).** Cues and pages cover the reference game. Riders can be added later without changing the rest.
- **A two-call definition, `compose` then `logic` (A).** It was a workaround for inference, and the final sketch
  does not need it.

## What was verified

- `pnpm run rfc:check` type-checks `api.ts`, `game.ts`, `misuse.ts` and `inference.ts` against the built library with
  the repository's strictest compiler options. It reports no errors.
- Each of the 54 expected errors in `misuse.ts` was read with its directive removed, to confirm that it fails for the
  reason its comment gives and not by accident.
- `bench/today.ts` and `bench/node-table.mjs` were run on this branch. Their numbers are in `README.md`.
- A second reviewer, who had seen none of the above, read the finished document against the sketch and the benchmarks.
  It reproduced the benchmark numbers and confirmed the walk-through of a shot, round for round.

That review also found gaps, and the document and sketch were changed for each:

- **Orders the tick left open.** Several nodes spawned at one boundary, several contacts of one node, timers due on
  one tick, and the pass of `select` over parents and children. "The tick" now states each.
- **Intents after the physics step.** A force asked in `touch` had no defined fate. It now waits in the body's row,
  which is in the checkpoint, and acts in the next tick.
- **What a node reads of itself.** Its own state, transform and velocity read back at once. Everyone else sees them
  from the next round.
- **The child in `hears`.** It is the child as the round began, or as it stood when it was removed.
- **A spent shell.** After `self.free()` a node runs nothing more, so a shell that overlaps two cars hits one.
- **Claims the sketch did not back.** `BaseRuntime` covers one node and not the tick, the prototype has fewer of the
  structures than the cost table implied, and a replica has to send props and signals as well. Each is now said.
- **The reference test could not pass.** The two cars faced each other across the block in the middle of the arena.
  The starts moved.
- **Two holes in the types.** A mortal scene was accepted as the root of a session, and no case covered a scene that
  needs an ancestor at a session root. Both are refused now, which makes 54 expected errors from 52.

What was not verified: there is no kernel behind the sketch. Every statement about behavior at run time is a design
decision that has only been read, not executed. The tests in `game.ts` are type-checked and have never run.
