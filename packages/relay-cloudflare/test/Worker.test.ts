import * as Relay from "@arcadekit/net/Relay";
import { describe, expect, it } from "@effect/vitest";
import { Exit, Option } from "effect";

import { provenOf, relay } from "../src/Worker.ts";

/** What a room was asked, and what it decided. */
interface Asked {
  readonly room: string;
  readonly status: number;
  /** The member it admitted, or the reason it refused. */
  readonly said: string;
}

/**
 * The rooms' namespace, each room deciding at its door as `RelayRoom` does:
 * `Relay.join`, with the name the front door handed it, in an empty room.
 */
const rooms = () => {
  const asked: Asked[] = [];
  const RELAY_ROOMS = {
    getByName: (room: string) => ({
      fetch: async (request: Request): Promise<Response> => {
        const joined = Relay.join(request.url, provenOf(request), []);
        const { said, status } = Exit.isSuccess(joined)
          ? { said: joined.value.peer, status: 200 }
          : Exit.findErrorOption(joined).pipe(
              Option.map((refused) => ({
                said: refused.reason,
                status: refused.status,
              })),
              Option.getOrThrow
            );
        asked.push({ room, status, said });
        return new Response(said, { status });
      },
    }),
  };
  return { asked, env: { RELAY_ROOMS } };
};

const socket = (address: string, headers: Record<string, string> = {}) =>
  new Request(`https://relay.example${address}`, {
    headers: { upgrade: "websocket", ...headers },
  });

describe("relay", () => {
  it("sends a peer to the room its address names, and the room admits anyone under a free name", async () => {
    const { asked, env } = rooms();
    const response = await relay().fetch(
      socket("/rooms/blue%20team?peer=ada"),
      env
    );
    expect(response.status).toBe(200);
    expect(asked).toEqual([{ room: "blue team", status: 200, said: "ada" }]);
  });

  it("hands the room the name its proof gives, and the room refuses a peer that asks for another", async () => {
    const { asked, env } = rooms();
    const proven = relay({ prove: () => "ada" });
    const refused = await proven.fetch(socket("/rooms/blue?peer=grace"), env);
    const admitted = await proven.fetch(socket("/rooms/blue?peer=ada"), env);
    expect([refused.status, admitted.status]).toEqual([403, 200]);
    expect(asked.map(({ said }) => said)).toEqual(["not your name", "ada"]);
  });

  it("overwrites the name a peer hands the room itself", async () => {
    const { asked, env } = rooms();
    const forged = { "x-arcadekit-relay-proven": "ada" };
    // With no proof, anyone: the forged name is taken away.
    await relay().fetch(socket("/rooms/blue?peer=grace", forged), env);
    // With one, the proven name replaces it.
    await relay({ prove: () => "grace" }).fetch(
      socket("/rooms/blue?peer=ada", forged),
      env
    );
    expect(asked.map(({ said }) => said)).toEqual(["grace", "not your name"]);
  });

  it("proves a name of any characters, from what the game's env holds", async () => {
    const { asked, env } = rooms();
    const tokens = new Map([["t1", "Ada Lovelace ✓"]]);
    const proven = relay<{ readonly tokens: Map<string, string> }>({
      prove: async (request, { tokens: issued }) =>
        issued.get(new URL(request.url).searchParams.get("token") ?? "") ??
        Relay.anyone,
    });
    const response = await proven.fetch(
      socket(
        `/rooms/blue?peer=${encodeURIComponent("Ada Lovelace ✓")}&token=t1`
      ),
      { ...env, tokens }
    );
    expect(response.status).toBe(200);
    expect(asked.map(({ said }) => said)).toEqual(["Ada Lovelace ✓"]);
  });

  it("answers what the game's routes answer, and sends the rest on", async () => {
    const { asked, env } = rooms();
    const routed = relay<{ readonly version: string }>({
      routes: (request, { version }) =>
        new URL(request.url).pathname === "/version"
          ? new Response(version)
          : undefined,
    });
    const own = await routed.fetch(
      new Request("https://relay.example/version"),
      { ...env, version: "7" }
    );
    const passed = await routed.fetch(socket("/rooms/blue?peer=ada"), {
      ...env,
      version: "7",
    });
    expect([own.status, await own.text(), passed.status]).toEqual([
      200,
      "7",
      200,
    ]);
    expect(asked).toEqual([{ room: "blue", status: 200, said: "ada" }]);
  });

  it("answers 426 a request that is no WebSocket, and asks no room", async () => {
    const { asked, env } = rooms();
    const response = await relay().fetch(
      new Request("https://relay.example/rooms/blue?peer=ada"),
      env
    );
    expect(response.status).toBe(426);
    expect(asked).toEqual([]);
  });
});
