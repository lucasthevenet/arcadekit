import { Scene } from "../src/index.ts";
import { Play } from "./Play.protocol.ts";
import { RunWorld } from "./Run.world.ts";

/** A run alone. Pure, so it has no Layer. */
export class Solo extends Scene.Tag("Solo", {
  world: RunWorld,
  protocols: [Play],
}) {}
