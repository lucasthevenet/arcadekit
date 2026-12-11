import { Scene } from "../src/index.ts";
import { Party as PartyProtocol } from "./Party.protocol.ts";
import { PartyWorld } from "./Party.world.ts";

/** Friends together. A match covers it and then it is back. */
export class Party extends Scene.Tag("Party", {
  world: PartyWorld,
  protocols: [PartyProtocol],
}) {}
