import { Scene } from "../src/index.ts";
import { Title } from "./Title.protocol.ts";
import { TitleWorld } from "./Title.world.ts";

/** The screen the game starts on. It needs nothing from outside. */
export class TitleScreen extends Scene.Tag("Title", {
  world: TitleWorld,
  protocols: [Title],
}) {}
