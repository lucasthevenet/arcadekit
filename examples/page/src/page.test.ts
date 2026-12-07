// @vitest-environment happy-dom
import { Component } from "@effect/ui";
import { HtmlLocator, HtmlScene } from "@effect/ui/html/testing";
import { Locator } from "@effect/ui/testing";
import { describe, expect, it } from "@effect/vitest";
import { Effect } from "effect";

import { Page, PageMessage } from "./page.ts";
import { Play } from "./play.ts";
import { Stage } from "./stage.ts";

const button = (name: string) => HtmlLocator.role("button", { name });

describe("the page", () => {
  it.effect(
    "starts a run on its canvas, holds it, starts another on the same canvas, and leaves it, as its Model says",
    () =>
      Effect.gen(function* () {
        const scene = yield* HtmlScene.make(Page, {});
        scene
          // No game yet: the canvas hosts no run.
          .expectMount(Stage.mount({ run: null, paused: false }))
          .click(button("Play"))
          .expectMount(Stage.mount({ run: { seed: 1 }, paused: false }))
          // What the run says reaches the page as messages.
          .subscription(
            "page/Play/Menu",
            PageMessage.ChangedMenu({ phase: "title" })
          )
          .subscription(
            "page/Play/Hud",
            PageMessage.ChangedHud({ caught: 0, level: "Absent" })
          )
          // A button sends what a key would, through a Command.
          .click(button("Start"))
          .resolve(Play.Start.make(), Component.noop)
          .subscription(
            "page/Play/Menu",
            PageMessage.ChangedMenu({ phase: "playing" })
          )
          .subscription(
            "page/Play/Hud",
            PageMessage.ChangedHud({ caught: 3, level: "Ready" })
          )
          .expect(Locator.text("Caught 3"))
          .toExist()
          // Held from the page: the run stands still, on the same canvas.
          .click(button("Hold"))
          .expectMount(Stage.mount({ run: { seed: 1 }, paused: true }))
          .click(button("Go on"))
          .expectMount(Stage.mount({ run: { seed: 1 }, paused: false }))
          .click(button("Quit"))
          .resolve(Play.Quit.make(), Component.noop)
          // Another run, with a seed of its own.
          .click(button("New game"))
          .expectMount(Stage.mount({ run: { seed: 2 }, paused: false }))
          .click(button("Leave"))
          .expectMount(Stage.mount({ run: null, paused: false }));
      })
  );
});

describe("the page's UI", () => {
  const sources = import.meta.glob("./*.ts", {
    query: "?raw",
    import: "default",
    eager: true,
  });
  /** What a file imports from, type-only imports among them. */
  const imported = (file: string): string[] => {
    const found: string[] = [];
    const pattern =
      /^\s*(?:import|export)\s(?:[^"';]*?\sfrom\s*)?["']([^"']+)["']/gmu;
    for (const match of sources[`./${file}`]!.matchAll(pattern)) {
      found.push(match[1]!);
    }
    return found.toSorted();
  };

  it("holds no reference to the world: it imports its bridge, the protocol's sizes, and the canvas it plays on", () => {
    expect(imported("page.ts")).toEqual([
      "./play.ts",
      "./protocol.ts",
      "./stage.ts",
      "@effect/ui",
      "@effect/ui/html",
      "effect",
    ]);
    // The bridge is made of the protocol alone.
    expect(imported("play.ts")).toEqual([
      "./protocol.ts",
      "@arcadekit/effect-ui",
    ]);
    // The canvas is where the game is named, and nothing else of the page.
    expect(imported("stage.ts")).toEqual([
      "./game.ts",
      "./play.ts",
      "@arcadekit/effect-ui",
      "arcadekit",
      "effect",
    ]);
    // And what the page shares with the game is keys: no component, no
    // system.
    expect(imported("protocol.ts")).toEqual([
      "arcadekit/Action",
      "arcadekit/Event",
      "arcadekit/View",
      "effect",
    ]);
  });
});
