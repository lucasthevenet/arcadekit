/** An agent, as far as a server can tell: it speaks MCP over HTTP. */
export async function agentOf(url: string) {
  let id = 0, session: string | undefined
  async function send(method: string, params?: object, notice = false): Promise<any> {
    const response = await fetch(url + "/mcp", {
      method: "POST",
      headers: {
        "content-type": "application/json", accept: "application/json, text/event-stream",
        ...(session !== undefined && { "mcp-session-id": session, "mcp-protocol-version": "2025-06-18" })
      },
      body: JSON.stringify({ jsonrpc: "2.0", method, ...(params && { params }), ...(!notice && { id: ++id }) })
    })
    session ??= response.headers.get("mcp-session-id") ?? undefined
    const text = await response.text()
    if (!response.ok) throw new Error(method + " answered " + response.status + ": " + text)
    if (notice) return undefined
    const json = response.headers.get("content-type")?.includes("event-stream")
      ? text.split("\n").filter(line => line.startsWith("data:")).map(line => line.slice(5)).at(-1)! : text
    const message = JSON.parse(json)
    if (message.error) throw new Error(method + " failed: " + JSON.stringify(message.error))
    return message.result
  }
  await send("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "1" } })
  await send("notifications/initialized", undefined, true)
  const run = (name: string, params: object) => send("tools/call", { name, arguments: params })
  const said = (answer: any) => answer.content.map(({ text }: { text: string }) => text).join("\n")
  return {
    tools: async (): Promise<string[]> => (await send("tools/list")).tools.map(({ name }: { name: string }) => name),
    /** The result of a tool. */
    async call(name: string, params: object = {}): Promise<any> {
      const answer = await run(name, params)
      if (answer.isError) throw new Error(name + " failed: " + said(answer))
      return answer.structuredContent.result
    },
    /** What a tool says when it has no answer. */
    async refused(name: string, params: object = {}): Promise<string> {
      const answer = await run(name, params)
      if (!answer.isError) throw new Error(name + " answered " + said(answer))
      return said(answer)
    }
  }
}
