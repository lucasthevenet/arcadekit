import * as Save from "arcadekit/Save";
import { Effect, Exit, Random } from "effect";

import * as Drift from "../Drift.ts";
import * as Message from "../Message.ts";
import type { Made, Turn } from "../Message.ts";
import type * as Room from "../Room.ts";
import { AwayTooLong, JoinRefused } from "../Session.ts";

/** How many pieces a peer that comes in takes before it says what it has. */
const TELL = 8;

/**
 * What a peer that asks a host to let it in is told of it: who it is, its
 * host, what its game is, with its host's name, what it says as it asks,
 * whether it watches, how long it waits for an answer, and how to read a
 * refusal.
 *
 * @internal
 */
export interface AskOptions<Refusal> {
  readonly me: string;
  readonly host: string;
  readonly made: Made;
  readonly hello?: unknown;
  readonly watch: boolean;
  readonly awayFor: number;
  readonly refusal: (said: unknown) => Refusal | undefined;
}

/**
 * Asks the host on `channel` to let this peer in, once a second of its own
 * hz until the host answers, takes the pieces of the save the host sends,
 * in any order and however often, says how many it has once a second and
 * every few, and returns the save, with the host's turns that came
 * meanwhile. It fails when the host refuses it, when the peer it asked
 * answers with what it was made with, and when no answer or no piece comes
 * for `awayFor`.
 *
 * @internal
 */
export const asking = <Refusal>(
  channel: Room.Channel,
  options: AskOptions<Refusal>
): Effect.Effect<
  { readonly save: Save.Save; readonly turns: ReadonlyMap<number, Turn> },
  | JoinRefused<Refusal>
  | Drift.Unlike
  | AwayTooLong
  | Save.LoadRefused
  | Room.Closed
> =>
  Effect.gen(function* () {
    const { awayFor, host, made, me } = options;
    const { hz } = made;
    // How many of its own calls it waits for an answer, or the next piece.
    const allowed = (awayFor / 1000) * hz;
    // A number of its own for this ask, which a crash doesn't repeat.
    const id = yield* Random.nextIntBetween(0, 2_147_483_647);
    const ask = yield* Effect.orDie(
      Message.encodeAsk({
        id,
        game: made.game,
        hz,
        ...(made.alike === undefined ? {} : { alike: made.alike }),
        ...(options.hello === undefined ? {} : { hello: options.hello }),
        ...(options.watch ? { watch: true as const } : {}),
      })
    );
    const pieces: (Uint8Array | undefined)[] = [];
    let of: number | undefined;
    // How many pieces it has, each before them too, and how many it had
    // when it last said so.
    let have = 0;
    let told = 0;
    const turns = new Map<number, Turn>();
    // Its calls, and the calls it last asked, last said what it has, and
    // last heard an answer or a new piece at.
    let calls = 0;
    let asked = Number.NEGATIVE_INFINITY;
    let said = Number.NEGATIVE_INFINITY;
    let answered = 0;
    for (;;) {
      // The host came to the channel again: what it may have missed, at once.
      let back = false;
      for (const arrived of yield* channel.receive()) {
        if (!("bytes" in arrived)) {
          back ||= "joined" in arrived && arrived.joined === host;
          continue;
        }
        if (arrived.from !== host) {
          continue;
        }
        const { bytes } = arrived;
        const piece = Message.decodePiece(bytes);
        if (Exit.isSuccess(piece)) {
          const { at, of: count } = piece.value;
          if (
            piece.value.id === id &&
            (of === undefined || of === count) &&
            at < count
          ) {
            of = count;
            if (pieces[at] === undefined) {
              pieces[at] = piece.value.bytes;
              answered = calls;
            }
          }
          continue;
        }
        const turn = Message.decodeTurn(bytes);
        if (Exit.isSuccess(turn)) {
          turns.set(turn.value.tick, turn.value);
          continue;
        }
        const refused = Message.decodeRefused(bytes);
        if (Exit.isSuccess(refused)) {
          if (refused.value.id === id) {
            const { refusal } = refused.value;
            return yield* new JoinRefused({
              host,
              refusal:
                refusal === undefined ? undefined : options.refusal(refusal),
            });
          }
          continue;
        }
        const answer = Message.decodeMade(bytes);
        if (Exit.isSuccess(answer)) {
          const differ = Drift.differences(made, answer.value);
          if (differ.length > 0) {
            return yield* new Drift.Unlike({
              peer: me,
              other: host,
              mine: made,
              theirs: answer.value,
              differ,
            });
          }
        }
      }
      if (of !== undefined) {
        while (have < of && pieces[have] !== undefined) {
          have++;
        }
      }
      if (of !== undefined && have === of) {
        // All of it: the host lets go of the save.
        yield* channel.send(
          yield* Effect.orDie(Message.encodeHave({ id, have })),
          { to: host }
        );
        break;
      }
      if (calls - answered >= allowed) {
        return yield* new AwayTooLong({ peers: [host], awayFor });
      }
      if (of === undefined) {
        if (back || calls - asked >= hz) {
          asked = calls;
          yield* channel.send(ask, { to: host });
        }
      } else if (back || have - told >= TELL || calls - said >= hz) {
        said = calls;
        told = have;
        yield* channel.send(
          yield* Effect.orDie(Message.encodeHave({ id, have })),
          { to: host }
        );
      }
      calls++;
      yield* Effect.sleep(1000 / hz);
    }
    const whole = new Uint8Array(
      pieces.reduce((length, piece) => length + piece!.length, 0)
    );
    let at = 0;
    for (const piece of pieces) {
      whole.set(piece!, at);
      at += piece!.length;
    }
    const save = yield* Save.decode(whole);
    return { save, turns };
  });
