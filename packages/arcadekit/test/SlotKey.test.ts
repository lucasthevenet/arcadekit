import { describe, expect, it } from "vitest";

import { slotKey } from "../src/Save/slotKey.ts";

describe("slotKey", () => {
  it("trims surrounding whitespace", () => {
    expect(slotKey(" auto ")).toBe("auto");
    expect(slotKey("\tslot2\n")).toBe("slot2");
  });

  it("leaves a name without padding unchanged", () => {
    expect(slotKey("kit")).toBe("kit");
  });
});
