---
"arcadekit": minor
---

`Entity.none` is the id of no entity, which a `Field.entity` holds where no entity was given. `of` and a singleton's initial value take every field, so a value that points at nothing yet names it, with no cast:

```ts
const Hunter = Component.define("game/Hunter", { target: Field.entity });
world.spawn(Hunter.of({ target: Entity.none }));
```

`world.live` returns `undefined` for it. `Entity` is exported from `arcadekit` and `arcadekit/Ecs` as a value now, beside the type. Nothing breaks.
