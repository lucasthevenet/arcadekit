// Plays the built page in headless Chromium, as a player would, and says
// what it saw. `pnpm --filter @arcadekit/example-page check` builds it first.
// It needs Playwright's Chromium: `pnpm exec playwright install chromium`.
//
// Each check is printed as it passes or fails, and the script exits 1 when
// one failed.
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { chromium } from "playwright";

const dist = path.join(path.dirname(fileURLToPath(import.meta.url)), "dist");
const types: Record<string, string> = {
  ".html": "text/html",
  ".js": "text/javascript",
  ".json": "application/json",
  ".png": "image/png",
  ".wav": "audio/wav",
};
const server = createServer((request, response) => {
  const { pathname } = new URL(request.url ?? "/", "http://localhost");
  const file = path.join(dist, pathname === "/" ? "index.html" : pathname);
  readFile(file).then(
    (data) => {
      response.writeHead(200, {
        "content-type": types[path.extname(file)] ?? "application/octet-stream",
      });
      response.end(data);
    },
    () => response.writeHead(404).end()
  );
});

let failures = 0;
const check = (name: string, ok: boolean, detail = ""): void => {
  console.log(
    `${ok ? "PASS" : "FAIL"} ${name}${detail ? `  (${detail})` : ""}`
  );
  if (!ok) {
    failures++;
  }
};
const sleep = (ms: number) =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, ms);
  });

await new Promise<void>((resolve) => {
  server.listen(0, resolve);
});
const base = `http://localhost:${(server.address() as AddressInfo).port}`;
const browser = await chromium.launch();
const page = await browser.newPage();
const errors: string[] = [];
page.on("pageerror", (error) => errors.push(String(error)));
page.on("console", (message) => {
  if (message.type() === "error") {
    errors.push(message.text());
  }
});

const hud = () => page.getByTestId("hud").textContent();
const button = (name: string) => page.getByRole("button", { name });
const pixels = () =>
  page
    .locator("canvas")
    .evaluate((canvas: HTMLCanvasElement) => canvas.toDataURL());
const blank = await page.evaluate(() => {
  const canvas = document.createElement("canvas");
  canvas.width = 480;
  canvas.height = 320;
  return canvas.toDataURL();
});

await page.goto(base);
await button("Play").waitFor();
check(
  "no game at first: the canvas hosts no run",
  (await hud()) === "No game" && (await pixels()) === blank
);

await button("Play").click();
await button("Start").waitFor({ timeout: 5000 });
await sleep(100);
check(
  "Play starts a run on the canvas: it draws its title, and its menu reaches the page",
  (await pixels()) !== blank
);

await button("Start").click();
await page.waitForFunction(
  () =>
    document
      .querySelector('[data-testid="hud"]')
      ?.textContent?.startsWith("Caught"),
  null,
  { timeout: 5000 }
);
const before = await pixels();
await sleep(300);
check(
  "Start, sent through a Command, starts the level: its files load and its stars fall",
  (await button("Pause").count()) === 1 && (await pixels()) !== before,
  (await hud()) ?? ""
);

// A key reaches the run through the canvas's devices.
await page.keyboard.press("KeyP");
await button("Resume").waitFor({ timeout: 2000 });
check("a key the game binds reaches the run: P pauses the game", true);
await button("Resume").click();
await button("Pause").waitFor({ timeout: 2000 });

await button("Hold").click();
await sleep(200);
const held = await pixels();
await sleep(1000);
check(
  "Hold stops the run's ticks from the page: for a second, nothing moves",
  (await pixels()) === held
);
await button("Go on").click();
await sleep(300);
check("Go on: the stars fall again", (await pixels()) !== held);

await button("New game").click();
await button("Start").waitFor({ timeout: 5000 });
check(
  "New game starts another run on the same canvas, at its title",
  (await button("Pause").count()) === 0
);

await button("Leave").click();
await button("Play").waitFor({ timeout: 2000 });
check("Leave stops the run", (await hud()) === "No game");

await button("Play").click();
await button("Start").waitFor({ timeout: 5000 });
await page.evaluate(() =>
  window.dispatchEvent(
    new PageTransitionEvent("pagehide", { persisted: false })
  )
);
await sleep(200);
check("a pagehide unmounts the page, and nothing fails", errors.length === 0);
check(
  "no page error or console error",
  errors.length === 0,
  errors.join(" | ")
);

await browser.close();
server.close();
console.log(
  failures === 0 ? "ALL CHECKS PASSED" : `${failures} CHECK(S) FAILED`
);
process.exit(failures === 0 ? 0 : 1);
