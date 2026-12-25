# Nodes: things that own their behavior

Use nodes when a game has things with behavior of their own: cars, enemies, turrets, doors, projectiles. Each is a class with its state, children and handlers in one place, as a scene is in Godot. Use one simulation scene with a model for a small game whose whole state fits in a few fields, and an ECS world for thousands of equal things.

## Shape of a node

```ts
import { Effect } from "effect"
import { Node, Node2D } from "arcadekit"

class Lamp extends Node.Service<Lamp>()("Lamp", {
  make: Effect.fnUntraced(function*({ at }: { readonly at: Node2D.At }) {
    yield* Node2D.place(at)
    const on = yield* Node.state(false)
    const switched = yield* Node.signal<boolean>()
    yield* Node.every("1 second", Effect.gen(function*() {
      yield* on.update(value => !value)
      yield* switched.emit(yield* on.get)
    }))
    return { on: on.get, switched }
  })
}) {}

class Street extends Node.Service<Street>()("Street", {
  make: Effect.fnUntraced(function*() {
    const flips = yield* Node.state(0)
    const lamp = yield* Lamp.add("First", { at: { x: 2, y: 0 } })
    yield* Node.connect(lamp.switched, () => flips.update(n => n + 1))
    return { flips: flips.get }
  })
}) {}

export const StreetGame = Node.simulation(Street)
```

`make` declares and connects. Handlers act. What `make` returns is the public side of the node, usually Effects that read or change it.

## Which tool

| Need | Use |
| --- | --- |
| A value that lasts | `Node.state(initial)`. Never a plain variable. |
| Something on every tick | `Node.process(effect)` |
| Something later, or again and again | `Node.after`, `Node.every`, or `Node.timer` for a cooldown |
| A child that is always there | `Type.add("Name", props)` |
| Things that come and go | `Node.group("Name", Type)`, then `spawn`, `all`, `find` and `free` |
| Tell the parent | A `Node.signal`. The parent connects to it. |
| Ask a node above | `yield* Type` in a handler |
| Two classes that need each other | `Node.Contract` for one, and `Node.implement` to say how it is made |
| End this node | `Node.free` |
| Remember another node | Store its `Node.self`. `Node.part(ref, Type)` finds what it offers. |
| Held controls | `Node.input(Group, player)` |
| A press or a choice | `Node.connect(Node.pressed(Group.Fire, player), ...)` |
| Players that come and go | `Node.connect(Node.joined, ...)` and `Node.left` |
| A sound or a policy outside | `Node.announce(message)`, listed in `emits` |
| A physics body, or a trigger | `Body2D.make` or `Body2D.area`, with `entered` and `exited` |
| Values for a menu or HTML | `shows` in the options of `Node.simulation` |

Signals go up and calls go down. A child never imports its parent. It emits, or asks for a contract.

## Mistakes to avoid

- `Effect.sleep`, promises and fibers in a node. A tick cannot wait.
- `Math.random`, `Date.now` and module variables. Use `Random` and `Clock` from Effect, and `Node.state`.
- `Node.players`, `Node.all`, `Node.part`, a pose or a raycast in `make`. They work in handlers.
- Importing a renderer into the file of a node. Views belong in `Canvas.node(Type, view)` and are drawn with `h.nodes(...)`.

Test a node alone. Implement the contract it asks for with a small root, run that with `Story.simulate`, and read it with `story.world(Game.contract)?.read(...)`.
