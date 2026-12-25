# Entities as scenes

A scene can live in the world of a scene above it. That gives a car, an enemy or a shot one home: a file with its body, its rules, its input, its picture and its end.

This is implemented in the branch that adds this file. The [guide](../../apps/docs/src/content/docs/guides/entities.md) teaches it, and `test/fixtures/derby` is the example the tests play.

## The problem

Scenes worked for screens, matches and seats. They did not work for the things inside a match. An entity had its parts in four places, and the match held them together by hand.

| What an entity needs | Where it was |
| --- | --- |
| A body | The world of the match. A child scene had no way in. |
| Rules | The `step` of the match, or a system that knows nothing of the entity's model |
| A life | A list in the model of the match, with ids and removal by hand |
| News, such as a hit | The match, which looked up whom it was about |

The larger games show what that leads to.

- **Last Light** has one `Ride` scene with a `step` of about 280 lines. It spawns and despawns the riders itself.
- **Kintsugi** keeps fighters, shots and impacts in one `DuelState` and hands out its own serial numbers.
- **Ion Rush** has one `Race` model with a list of rivals.

Each works. In each, adding a kind of entity means editing the scene of the match.

## What Godot does

A Godot scene is a tree of nodes that is saved, instanced and nested like a class. These are the parts that make its games easy to structure, and what each became here.

| Godot | Here |
| --- | --- |
| A scene is reusable and is best written with [no dependencies](https://docs.godotengine.org/en/stable/tutorials/best_practices/scene_organization.html) on what is around it | A contract and its logic. An entity imports the world and the contracts it uses, and never the match. |
| Every body below a viewport shares one physics space, wherever its node is | `within: space`. The nearest scene above that owns that world is the host. |
| A script changes its own body before the physics step | `$.put` in `step`. The systems and the solver run after all entities had their turn. |
| `add_child(shell)`, usually on a common ancestor and not on the shooter | `$.spawn(Shell, props)`, which adds to the nearest collection above |
| `queue_free()` ends a node at the end of the frame | `$.free()` ends a scene at the commit. It hears nothing more until then, so it cannot die twice in one tick. |
| Nodes placed in the editor can free themselves like any other | `Scene.many(CrateLogic, { start })` |
| `body_entered(body)` on the node itself | `Physics2D.Contact` in `accepts`, heard by both sides |
| `if body.has_method("damage"): body.damage(1)` | `$.tell(b, new Damage({ points: 1 }))` |
| Call down, signal up | `$.send` and `$.tell` down, `$.emit` up. This was so already. |
| `MultiMesh` and the servers for crowds, because thousands of nodes are slow | Rows and systems in the same world |

Some of it stays behind on purpose.

- **Mutable nodes and inheritance.** See the first design below.
- **Paths such as `get_node("../Player")`.** `uses` names a contract, and the compiler checks that it is in scope.
- **Groups.** `$.all(Kart)` and `$.tell` cover what the games here needed.
- **A transform for each node.** The simulation has poses in one space. [Later work](#later) covers views.

## Two designs

### Nodes as objects

The first design copies Godot: classes with fields, methods and a mutable tree.

```ts
class Shell extends Body2D {
  left = 90
  onContact(other: Node) {
    if (other instanceof Damageable) other.damage(1)
    this.free()
  }
  process() { if (this.left-- === 0) this.free() }
}
class Kart extends Body2D {
  process(dt: number) { if (this.input.fire) this.parent.add(new Shell(this.muzzle())) }
}
```

It is short and familiar. It costs what this engine is for.

- **Rollback.** Each tick has to be undone. With objects, every class writes how it is saved, loaded, spawned again and despawned. Godot's rollback addon asks its users for exactly that.
- **Order.** A kart that changes another kart at once gives a result that depends on who runs first.
- **Checkpoints.** A saved tree needs a registry from names to classes. Today `children` finds every logic again from the model.
- **Types.** A parent, a sibling or a method that is missing shows up at run time.

### Scenes with a place

The second design keeps scenes as they are, immutable and selected by `children`, and adds what an entity lacks.

```ts
const Shell = Scene.simulation({
  name: "Shell", key: Schema.Int, props: Muzzle, model: Schema.Struct({ left: Schema.Int }),
  within: space, parts: Body.parts, accepts: [Physics2D.Contact]
})
const ShellLogic = Shell.logic({
  init: () => ({ left: 90 }),
  parts: ({ props }) => Body.at(round, props),
  on: { Contact: ($, { phase, b }) => phase === "begin" ? $.tell(b, new Damage({ points: 1 })).free() : $ },
  step: $ => $.model.left === 0 ? $.free() : $.evolve({ left: left => left - 1 })
})
```

**This is the one to build.** Every value has one owner, a game author learns three ideas, and rollback, replay, checkpoints and types keep working without a line in the game.

| Value | Owner in the first design | Owner in the second design |
| --- | --- | --- |
| Pose and speed | The node, and the solver's copy | The world. The scene reads and puts its own. |
| Health, ammunition | The node | The model of the scene |
| Who exists | The tree, changed from anywhere | The scene that selects or holds it |
| The number of a shot | Nobody, or a static counter | The node that holds the collection |

## How it works

### A place

The kernel spawns the entity in the commit that mounts the scene and removes it in the commit that ends it. A reference to it is saved on the node. The scene alone writes its parts, beside the systems of the world. If anything else despawns the entity or takes a part away, the tick fails and names the scene.

The type of a logic with `within` asks for that world above it, as `uses` asks for a scene. A shell in a match without the world does not compile.

### A collection

`children` stays a pure function of the model. `Scene.many` returns a place in that answer, and the members are data on the node that holds it: a slot, a number and the props. That is why a restored checkpoint can rebuild the tree without a registry. A collection the logic stops selecting ends with its members.

`$.spawn` looks up through the tree for the collection, so a kart does not know who holds the shells. The holder must be there, or the tree does not compile.

### A tick

1. The scene that owns the world hears its timers, messages and input.
2. Each scene that lives there does the same and runs its `step`. What they put goes in together.
3. Systems run, then the solver.
4. Each contact goes to the owner, then to the scenes of both bodies.
5. The remaining systems run, then the `step` of the owner.
6. Messages are delivered in rounds, as before.
7. The commit ends and mounts scenes, and moves their entities out and in.

An entity reads the others as they were when the round began. The kernel can visit scenes in reverse, and a test holds 200 ticks of the derby to the same bytes both ways.

### What else changed

- `shares` and `invariants` receive `parts`. Views have `h.parts`, and `h.lerp` and `h.between` pass the parts second.
- `Story.ground(world, build?)` runs one entity alone. `story.parts` and `story.spawned` read it.
- A contract with `key: Schema.Int` gave handlers the text of the number, and `$.get(Mob, 3)` found nothing. Handlers now get the number.
- The format of a checkpoint is still 5. The two new fields appear only on nodes that need them.

Nothing was removed. The tests and examples from before pass unchanged.

## What it costs

`pnpm run bench:scene-residents`, the median of one tick in milliseconds, in a shared cloud container.

| Entities | A scene each | Scenes, 2% send news | Scenes that spawn and end | Rows and a system |
| --- | --- | --- | --- | --- |
| 50 | 0.59 | 0.47 | 0.77 | 0.05 |
| 200 | 1.16 | 1.30 | 0.95 | 0.06 |
| 1000 | 6.56 | 7.57 | 5.31 | 0.21 |

The cost grows in line with the number of entities. A correction in an online match runs several ticks in one frame, so a match with rollback can afford fewer. A few hundred scenes are fine for a local game. Use rows for crowds.

A game that uses none of this pays about 1 µs more per tick, from about 16 to 17 µs in `bench/tick.ts`. A rollback of 12 ticks goes from about 190 to 205 µs.

## Next to the ECS

Scenes do not replace systems. A rule for one kind of entity goes in its scene. A rule that concerns many kinds alike, such as gravity wells or a flock, is a system, and it moves scenes and rows without knowing which is which.

The [proposal that a component names its systems](https://github.com/lucasthevenet/arcadekit/pull/941) is about rows and stays useful. It catches a prefab that no system drives. An entity scene has its rule in its own `step`, so it cannot be forgotten in that way.

## Later

These were left out because no game here needs them yet, or because this has to settle first.

- **Views inside views.** A turret drawn relative to its tank. Today a view draws at the pose it reads.
- **An entity made of several bodies**, with joints between scenes. A scene has one entity.
- **A message from a system to the scene of an entity.** A system can only tell the scene that owns the world.
- **A compile error for a part the world does not store.** It is refused when the contract is declared.
- **Parts and collections in the inspector.** It shows the nodes and models of entity scenes, without their parts.
- **Moving a large game over.** Last Light and Kintsugi are open pull requests and were not touched. Porting one is the best next test of this design.
