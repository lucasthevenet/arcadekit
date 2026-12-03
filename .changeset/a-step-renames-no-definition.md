---
"arcadekit": minor
---

A step of `Migrate.step` renames no component, field, event, action or state. Each gives the names it had with `Migrate.was`, piped on its definition, and a load renames it before each step and in the fit. A step still renames a state's value, with `renameStateValue`, since a value has no definition of its own.

- A load renames as it did. A component keeps its data and what its change queries had yet to visit, an event its waiting events with where each system had read to, an action its queued actions in their place, and a state its value and the tags of its values.
- A step that renamed what `Migrate.was` gave failed the load with a message that `Migrate.was` renamed it already. The message goes with the methods.

**Breaking**

- `Migrate.Contents` loses `renameComponent`, `renameField`, `renameEvent`, `renameAction` and `renameState`. A step that called one drops the call, and the definition gives the name it had:

```ts
// renameComponent("game/Vessel", Ship), and renameField(Ship, "armor", "shield")
const Ship = Component.define("game/Ship", {
  shield: Field.f64.pipe(Migrate.was("armor")),
}).pipe(Migrate.was("game/Vessel"));

// renameEvent("game/Moored", Docked)
const Docked = Event.define(
  "game/Docked",
  Schema.Struct({ at: Schema.Int })
).pipe(Migrate.was("game/Moored"));

// renameAction("game/Turn", Steer)
const Steer = Action.define("game/Steer", {
  payload: Schema.Struct({ dx: Schema.Int }),
}).pipe(Migrate.was("game/Turn"));

// renameState("game/Trip", Voyage)
const Voyage = State.define("game/Voyage", ["port", "sailing"]).pipe(
  Migrate.was("game/Trip")
);
```

- A step left with nothing to do stays, as `Migrate.step(from, () => {})`, since a save of its version loads only through a step to the next.
- A game whose step renamed a component, and whose later version defines another of the old name, has no change of `Contents` left that tells the two apart. `Migrate.was` can't give a name another component of the same world has. Without it, a save older than the rename loads the old component as the new one: a field of the same name keeps its values, any other is dropped, and a step that names the renamed component fails. Give a new definition a name no definition of an earlier version had. A step from the version that held the old component can still rename it by hand, in `save.world`.
