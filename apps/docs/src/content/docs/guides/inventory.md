---
title: "Inventory and crafting"
topics: [inventory]
---

Define the layout once and give each player, chest or merchant a separate state. Inventory edits return an Effect `Result` synchronously, so a scene can check the outcome in `decide` and commit it in `evolve`. The original slots stay intact on success and failure.

```ts
import { Result, Schema } from "effect"
import { Action, Event, Rejection, Scene, Tick } from "arcadekit"
import { Crafting, Inventory } from "arcadekit/inventory"

const Pack = Inventory.define({
  name: "Pack", slots: 3,
  items: { Clay: { stack: 4 }, Cup: { stack: 2 }, Mold: { stack: 1 } }
})
const Pottery = Crafting.define(Pack, {
  Fire: { take: { Clay: 2 }, keep: { Mold: 1 }, give: { Cup: 1 } }
})

class Crafted extends Event.make("Crafted", { pack: Pack.schema }) {}
class Blocked extends Rejection.make("Blocked", { reason: Pack.failure }) {}
class Craft extends Action.make("Craft", {
  input: { recipe: Pottery.recipe, batches: Schema.Literals([1, 2]) },
  events: [Crafted], rejects: [Blocked]
}) {}

const Workshop = Scene.define({
  name: "Workshop", clock: Tick.fixed(30), model: Pack.schema, actions: [Craft]
}).logic({
  init: () => Pack.initial({ Clay: 4, Mold: 1 }),
  decide: {
    Craft: ({ model }, { recipe, batches }) =>
      Result.match(Pottery.craft(model, recipe, batches), {
        onSuccess: pack => [new Crafted({ pack })],
        onFailure: reason => new Blocked({ reason })
      })
  },
  evolve: { Crafted: (_, event) => event.pack }
})

const turn = Workshop.step(Workshop.initial({}), {
  actions: [new Craft({ recipe: "Fire", batches: 2 })]
})
Pack.count(turn.state.model, "Cup") // 2
Pack.count(turn.state.model, "Mold") // 1
```

`Pottery.craft` consumes all inputs for the requested batch, checks the retained tools once, then places all outputs. The clay can free a slot for the cups. A missing tool or insufficient space rejects the entire batch. An output from one repetition cannot fund the next repetition within that batch. Preview a recipe by checking the same result in a view. Check it again against the current model when the action arrives.

## Work with slots

| Call | Behavior |
| --- | --- |
| `Pack.count(bag, item)`, `Pack.space(bag, item)` | Count all units or the number that would fit if only this item were added. |
| `Pack.add(bag, { Clay: 3 })` | Fill partial stacks from left to right, then empty slots. Multi-item operations process IDs in sorted order. |
| `Pack.remove(bag, { Clay: 2 })` | Consume from the last matching slot first. |
| `Pack.move(bag, from, to, quantity?)` | Move to an empty slot, merge with a matching stack or swap two different whole stacks. Omit the quantity to move everything. |
| `Pack.discard(bag, slot, quantity?)` | Remove from this specific slot. Omit the quantity to clear it. |
| `Pack.transfer(bag, chest, { Cup: 1 })` | Return both updated owners as `{ source, target }` on success. Both use the same inventory definition. |
| `Pack.exchange(bag, { take, keep, give }, times)` | Apply the same atomic rules as crafting to a one-off exchange. Only `take` and `give` scale with the multiplier. |

Use `Pack.item`, `Pack.slot` and `Pottery.recipe` in input schemas. Slots are zero-based. A failure carries a `_tag` of `MissingItem`, `NoSpace`, `EmptySlot` or `OccupiedSlot`. The first two report the item, units needed and units available. Invalid definitions, unknown IDs, out-of-range indices, unsafe arithmetic and nonpositive quantities throw. Validate player requests at the boundary and derive prices, quantities and ownership from trusted rules.

Put `Pack.schema` in a scene model, an ECS value component or a save profile. It validates the inventory name, slot count, item IDs and stack sizes. Migrate saved layouts when changing the catalogue. The game chooses who can transfer items and when a recipe finishes. [Moonbrew](../../../../../../examples/inventory.ts) uses a second inventory for deliveries and derives earnings from its contents so duplicate requests cannot pay twice.

Run `pnpm run test:inventory` for the browser controls and a Node-to-Chromium replay with rejected actions. `pnpm run bench:inventory` measures 128 crafts and 128 transfers per turn across 256 inventories and repeats 300 turns from a checkpoint. Timings exclude serialization and rendering.
