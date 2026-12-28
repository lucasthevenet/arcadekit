/**
 * An agent, a development server of Vite and a page, as a project has them: `DevToolsVite.plugin` over the game in
 * `packages/devtools/test/fixtures/agent`, which has no tools of its own.
 */
import { strict as assert } from "node:assert"
import { spawn } from "node:child_process"
import { once } from "node:events"
import { mkdtemp, rm } from "node:fs/promises"
import { createServer } from "node:net"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { test as base, soon } from "../../arcadekit/test/example-browser.mjs"
import { agentOf } from "./agent.ts"

const root = fileURLToPath(new URL("./fixtures/agent", import.meta.url))
const vite = fileURLToPath(new URL("./bin/vite.js", import.meta.resolve("vite/package.json")))

async function freePort() {
  const probe = createServer().listen(0, "127.0.0.1")
  await once(probe, "listening")
  const { port } = probe.address()
  probe.close()
  await once(probe, "close")
  return port
}

/** Start Vite in a process of its own. The plugin does nothing in one that runs tests. */
async function serve(env) {
  const { VITEST: _, NODE_ENV: __, ...rest } = process.env
  const child = spawn(process.execPath, [vite, root], { env: { ...rest, ...env }, stdio: ["ignore", "pipe", "pipe"] })
  const gone = once(child, "exit")
  let output = ""
  for (const stream of [child.stdout, child.stderr]) stream.on("data", text => { output += text })
  return {
    said: () => output,
    async stop() {
      child.kill()
      await gone
    }
  }
}

const test = base.extend({
  project: async ({}, use) => {
    const cache = await mkdtemp(join(tmpdir(), "arcadekit-vite-")), port = await freePort(), tools = await freePort()
    const servers = []
    try {
      await use({
        tools: "http://127.0.0.1:" + tools, page: `http://127.0.0.1:${port}/play/`,
        async start(env = {}) {
          const server = await serve({ PORT: String(port), TOOLS_PORT: String(tools), CACHE_DIR: cache, ...env })
          servers.push(server)
          return server
        }
      })
    } finally {
      for (const server of servers) await server.stop()
      await rm(cache, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
    }
  }
})

const eventually = async (ask, check, what) => {
  const end = Date.now() + 30_000
  for (;;) {
    const answer = await ask().catch(error => error)
    if (!(answer instanceof Error) && check(answer)) return answer
    if (Date.now() > end) throw new Error(`${what} never came: ${answer instanceof Error ? answer.stack : JSON.stringify(answer)}`)
    await new Promise(resolve => setTimeout(resolve, 100))
  }
}

test("an agent reads and pauses a game that Vite serves", async ({ browser, project }) => {
  const server = await project.start()
  await eventually(async () => server.said(), said => said.includes(project.tools + "/mcp"), "The address of the server")
  const agent = await agentOf(project.tools)
  assert.match(await agent.refused("list_nodes"), /Open the page/)
  assert.ok(!(await agent.tools()).includes("play"))

  const page = await browser.newPage()
  page.setDefaultTimeout(10_000)
  await eventually(() => page.goto(project.page), () => true, "The page")
  const ui = page.frameLocator("iframe[title='Arcadekit inspector']")
  await ui.locator("#launcher").waitFor()
  // Vite loads the first page again at once when it has found what to bundle, so this waits for one that stays.
  const live = await eventually(() => agent.call("list_games"), games => games.some(it => !it.gone && it.tick > 60), "The game")
  const { game, host, matches, title } = live.find(it => !it.gone)
  assert.deepEqual([host, title, matches[0].path], ["browser", "Lantern", "Page/Lantern/Night"])

  // What the agent does is what the person sees.
  const { tick } = await agent.call("pause")
  await soon(async () => assert.equal(await ui.locator("#launch").innerText(), "Paused"))
  assert.equal((await agent.call("step", { ticks: 10 })).tick, tick + 10)
  const age = async at => Object.values((await agent.call("get_node", { match: matches[0].path, node: "Flame", tick: at })).state)[0]
  assert.equal(await age(tick + 10) - await age(tick), 10)
  await agent.call("resume")
  assert.equal((await agent.call("wait", { tick: tick + 20 })).met, true)

  // A page that is loaded anew is another program, and what the first one logged stays.
  await page.reload()
  const next = await eventually(() => agent.call("list_games"), games => games.some(it => !it.gone && it.game !== game && it.tick > 5), "The game after the reload")
  assert.equal(next.find(it => it.game === game)?.gone, true)
  const id = next.find(it => !it.gone).game
  const lit = async of => (await agent.call("read_logs", { game: of, text: "lit" })).total
  await soon(async () => assert.deepEqual([await lit(game), await lit(id)], [1, 1]))

  // The game breaks, and says why.
  await page.getByText("Lantern").click()
  await page.keyboard.press("b")
  const ended = await eventually(() => agent.call("list_games"), games => games.some(it => it.game === id && it.ended), "The end")
  assert.match(ended.find(it => it.game === id).ended.cause, /dropped/)
  assert.equal((await agent.call("get_node", { game: id, match: matches[0].path, node: "Flame" })).type, "Flame")
})

test("a page without a panel is read and played too, and a taken port is no reason to stop", async ({ browser, project }) => {
  const taken = createServer().listen(Number(new URL(project.tools).port), "127.0.0.1")
  await once(taken, "listening")
  const first = await project.start({ PANEL: "off" })
  await eventually(async () => first.said(), said => said.includes("Give DevToolsVite.plugin another `port`"), "The warning")
  const page = await browser.newPage()
  page.setDefaultTimeout(10_000)
  await eventually(() => page.goto(project.page), () => true, "The page")
  assert.equal(await page.locator("meta[name=arcadekit-devtools]").count(), 0)
  await first.stop()
  taken.close()
  await once(taken, "close")

  const second = await project.start({ PANEL: "off", INPUT: "on" })
  await eventually(async () => second.said(), said => said.includes(project.tools + "/mcp"), "The address of the server")
  await eventually(() => page.goto(project.page), () => true, "The page")
  const agent = await agentOf(project.tools)
  await eventually(() => agent.call("list_games"), games => games.some(it => !it.gone && it.tick > 60), "The game")
  assert.equal(await page.locator("iframe").count(), 0)

  const { tick } = await agent.call("pause")
  assert.deepEqual((await agent.call("list_actions")).actions.map(({ action }) => action), ["Lantern.Break", "Lantern.Oil"])
  const oil = { hold: { "Lantern.Oil": true } }
  const played = await agent.call("play", { steps: [oil, { ticks: 4 }, { ...oil, ticks: 3 }, {}] })
  assert.deepEqual([played.ran, played.tick, played.paused], [9, tick + 9, true])
  assert.equal((await agent.call("get_node", { match: "Page/Lantern/Night", node: "Flame" })).state.oil, 2)
})
