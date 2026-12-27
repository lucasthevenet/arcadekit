// Decision: is a sound for the click that unlocks the device lost, if whatever is asked for on a locked device is dropped?
import { createServer } from "node:http"
import { createRequire } from "node:module"
const { chromium } = createRequire(import.meta.url)("playwright")
const server = createServer((_, r) => r.setHeader("content-type", "text/html").end("<!doctype html><body style='height:500px'>x")).listen(0); await new Promise(r => server.once("listening", r))
const rows = []
for (const event of ["pointerdown", "keydown"]) for (let i = 0; i < 8; i++) {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH, args: ["--autoplay-policy=document-user-activation-required"] })
  const page = await browser.newPage(); await page.goto(`http://localhost:${server.address().port}/`)
  await page.evaluate(async event => { const ctx = window.ctx = new AudioContext(); await ctx.resume(); await ctx.suspend(); await new Promise(r => setTimeout(r, 700)); /* This headless browser never locks a device, so it is suspended by hand. */ const before = ctx.state, clock = +ctx.currentTime.toFixed(3)
    window.out = new Promise(done => addEventListener(event, () => { const t = performance.now(), ms = () => +(performance.now() - t).toFixed(1), row = { event, before, clock }
      const sound = (name, next) => { const b = ctx.createConstantSource(); row[name + ": state"] = ctx.state; b.onended = () => { row[name + ": 50 ms sound over after ms"] = ms(); next?.() }; b.connect(ctx.destination); b.start(); b.stop(ctx.currentTime + 0.05) }
      ctx.resume().then(() => { row["running after ms"] = ms() }); sound("same moment", () => done(row))
      requestAnimationFrame(() => { row["next frame after ms"] = ms(); row["next frame: state"] = ctx.state }) }, { once: true })) }, event)
  await (event === "keydown" ? page.keyboard.press("Enter") : page.mouse.click(20, 20))
  rows.push(await page.evaluate(() => window.out)); await browser.close()
}
server.close(); console.table(rows)
