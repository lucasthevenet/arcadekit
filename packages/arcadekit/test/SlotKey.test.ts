import { describe, expect, it } from "@effect/vitest";

import { slotKey } from "../src/Save/slotKey.ts";

describe("slotKey", () => {
  it("trims a slot name", () => {
    expect(slotKey("auto")).toBe("auto");
    expect(slotKey("  slot2  ")).toBe("slot2");
  });
});
