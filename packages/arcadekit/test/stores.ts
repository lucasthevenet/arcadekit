import { SnapshotError } from "../src/Ecs/index.ts";
import type { Encoded, Store } from "../src/Ecs/Store.ts";

/**
 * A store for the tests: text in order, each saved as `{ said }`, and one
 * text, "unsayable", that it can't save and hashes as null.
 */
export class Shouts implements Store<readonly string[]> {
  readonly name: string;
  readonly betweenTicks: boolean;
  readonly hashed = true;
  values: string[] = [];
  private txLength = 0;

  constructor(name: string, betweenTicks = false) {
    this.name = name;
    this.betweenTicks = betweenTicks;
  }

  load(data: unknown): void {
    for (const one of data as { said: unknown }[]) {
      if (typeof one.said !== "string") {
        throw new SnapshotError(
          "store changed",
          "Can't load the shouts: a shout is a string"
        );
      }
      this.values.push(one.said);
    }
  }

  capture(): readonly string[] {
    return this.values.slice();
  }

  encode(moment: readonly string[]): Encoded | undefined {
    if (moment.length === 0) {
      return undefined;
    }
    return {
      saved: moment.map((value) => ({ said: value })),
      hashed: moment.map((value) => (value === "unsayable" ? null : value)),
      ...(moment.includes("unsayable")
        ? { refused: "Can't save the shouts: that is not said" }
        : {}),
    };
  }

  rewind(moment: readonly string[]): void {
    this.values = moment.slice();
  }

  clear(): void {
    this.values = [];
  }

  begin(): void {
    this.txLength = this.values.length;
  }

  rollback(): void {
    this.values.length = this.txLength;
  }

  commit(): void {}
}
