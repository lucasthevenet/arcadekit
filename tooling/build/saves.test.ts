import { describe, expect, it } from "vitest";

import { SAVE_NAME, isSaveName } from "./saves.ts";

describe("corpus save names", () => {
  it.each([
    "0.7.0-2026-12-01.save",
    "0.7.0-2026-12-03.2.save",
    "1.0.0-beta.1-2026-01-02.save",
  ])("%s matches", (name) => {
    expect(isSaveName(name)).toBe(true);
    expect(name).toMatch(SAVE_NAME);
  });

  it.each([
    "save.bin",
    "0.7.0.save",
    "0.7.0-12-01.save",
    "latest.save",
    "0.7.0-2026-12-01.SAVE",
  ])("%s is refused", (name) => {
    expect(isSaveName(name)).toBe(false);
  });
});
