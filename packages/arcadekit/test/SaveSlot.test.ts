import { describe, expect, it } from "@effect/vitest";

import { slotKey } from "../src/SaveSlot.ts";

describe("slotKey", () => {
  it("returns the slot name without leading or trailing whitespace", () => {
    expect(slotKey("auto")).toBe("auto");
    expect(slotKey("  slot2  ")).toBe("slot2");
    expect(slotKey("\tkeep\n")).toBe("keep");
  });
});
