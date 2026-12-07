import type { Channel, OutgoingMessage, SendResult } from "./types";

/** In-memory channel for tests: records every message and can be told to fail. */
export class FakeChannel implements Channel {
  readonly sent: OutgoingMessage[] = [];
  /** Results to return, in order; once used up, sends succeed. */
  private script: Array<SendResult | Error> = [];
  delayMs = 0;

  constructor(readonly name = "fake") {}

  /** Queue results for the next sends. An Error is thrown rather than returned. */
  willReturn(...results: Array<SendResult | Error>) {
    this.script.push(...results);
    return this;
  }

  async send(message: OutgoingMessage): Promise<SendResult> {
    if (this.delayMs > 0) await new Promise((r) => setTimeout(r, this.delayMs));
    const next = this.script.shift();
    if (next instanceof Error) throw next;
    if (next && !next.ok) return next;
    this.sent.push(message);
    return next ?? { ok: true, externalId: `fake-${this.sent.length}` };
  }
}
