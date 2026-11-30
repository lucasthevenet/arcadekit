import type { CommandBuffer } from "./Ecs/commands.ts";
import { Component, Field } from "./Ecs/component.ts";
import type { ComponentDef } from "./Ecs/component.ts";
import type { Spawned } from "./Ecs/Spawned.ts";
import type { World as EcsWorld } from "./Ecs/World.ts";
import * as Query from "./Query.ts";

/** @internal The component of `Timer.Lifetime`, which the app's loop counts down. */
export const Lifetime: ComponentDef<
  { left: typeof Field.f64 },
  "table",
  "arcadekit/Timer.Lifetime",
  never
> = Component.define("arcadekit/Timer.Lifetime", { left: Field.f64 });

const Mortal = Query.all(Lifetime).pipe(Query.writes(Lifetime));

/**
 * @internal Counts every lifetime down by `delta`, and despawns the entity of
 * each that runs out.
 */
export const expire = (
  world: EcsWorld,
  commands: CommandBuffer<Spawned>,
  delta: number
): void => {
  const neverMetALifetime = world.component(Lifetime.name) !== Lifetime;
  if (neverMetALifetime) {
    return;
  }
  world.view(Mortal).each((life, entity) => {
    const left = life.left > delta ? life.left - delta : 0;
    life.left = left;
    if (left <= 0) {
      commands.despawn(entity);
    }
  });
  commands.apply();
};
