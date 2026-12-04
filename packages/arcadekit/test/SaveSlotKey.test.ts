import { describe, expect, it } from "vitest";

import { slotKey } from "../src/SaveSlotKey.ts";

describe("slotKey", () => {
  it("trims surrounding whitespace from a slot name", () => {
    expect(slotKey("  auto  ")).toBe("auto");
    expect(slotKey("\tkit\n")).toBe("kit");
    expect(slotKey("slot2")).toBe("slot2");
  });
});