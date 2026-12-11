/**
 * A look is how one world is drawn. It lives with the host, so a scene
 * file imports no renderer. The host lists the looks a canvas wears, and
 * each is applied to the world it names when that world plays.
 *
 *   const RunLook = Look.of(RunWorld, { systems: [DrawHorde] })
 */
import { App } from "arcadekit";
import type { AnySystem } from "arcadekit/Plugin";
import { Context } from "effect";

/**
 * Frame systems that draw one world, paired with that world.
 *
 * @category Models
 */
export interface Look {
  /** The world these systems draw. */
  readonly world: World;
  /** Frame systems. They read the world and do not change it. */
  readonly systems: readonly AnySystem[];
}

/**
 * Pairs a world with the frame systems that draw it. The world is the one
 * the scene plays; the systems are the host's.
 *
 * @category Constructors
 */
export const of = (
  world: World,
  options: { readonly systems: readonly AnySystem[] }
): Look => ({ world, systems: options.systems });

/**
 * A world as a scene stores it: the same fields `App.define` fills, wide
 * enough that any game is one.
 */
export interface World {
  readonly plugins: App.Plugins;
  readonly systems: App.Systems;
  readonly handlers: App.Handlers;
  readonly version: number;
  readonly migrations: readonly App.Game["migrations"][number][];
}

/**
 * The world's game with the looks that name it appended, so a run of the
 * world draws them. Looks that name another world are left out. The host's
 * systems are frame systems, listed after the world's own.
 */
export const wearing = (world: World, looks: readonly Look[]): App.Game => {
  const systems: AnySystem[] = [...world.systems];
  for (const look of looks) {
    if (look.world === world) {
      systems.push(...look.systems);
    }
  }
  return {
    plugins: world.plugins,
    systems,
    handlers: world.handlers,
    version: world.version,
    migrations: world.migrations,
  } as unknown as App.Game;
};

/**
 * The looks the host listed for the canvas. A scene reads them when it
 * starts, and wears the ones that name its world. The default is none,
 * which is how a test plays a world with nothing drawn.
 */
export const Looks: Context.Reference<readonly Look[]> = Context.Reference<
  readonly Look[]
>("flow/Looks", {
  defaultValue: () => [],
});
