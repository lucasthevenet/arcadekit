import { describe, expect, it } from "@effect/vitest";

import { slotKey } from "../src/Save/slotKey.ts";

describe("slotKey", () => {
  it("trims surrounding whitespace from a slot name", () => {
    expect(slotKey("auto")).toBe("auto");
    expect(slotKey("  level  ")).toBe("level");
    expect(slotKey("\tfinished\n")).toBe("finished");
  });
});
