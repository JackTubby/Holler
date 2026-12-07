import { TelegramApi } from "../../src/channels/telegram/api";

type Reply = { ok: true; result: unknown } | { ok: false; error_code: number; description: string };

/**
 * A stand-in for api.telegram.org: records each call and answers with a
 * plausible result, or with a scripted reply for a given method.
 */
export function fakeTelegram() {
  const calls: Array<{ method: string; params: Record<string, unknown> }> = [];
  const scripted = new Map<string, Array<Reply | Error>>();
  let nextMessageId = 100;

  const fetchFn = async (url: string, init?: RequestInit) => {
    const method = url.split("/").pop() ?? "";
    const params = JSON.parse(String(init?.body ?? "{}"));
    calls.push({ method, params });
    // A real getUpdates holds the connection open; resolving instantly would spin the poll loop.
    if (method === "getUpdates") await new Promise((r) => setTimeout(r, 5));
    const next = scripted.get(method)?.shift();
    if (next instanceof Error) throw next;
    const reply: Reply = next ?? {
      ok: true,
      result:
        method === "sendMessage"
          ? { message_id: nextMessageId++, chat: { id: Number(params.chat_id) } }
          : method === "getUpdates"
            ? []
            : true,
    };
    return new Response(JSON.stringify(reply), { status: reply.ok ? 200 : reply.error_code });
  };

  return {
    api: new TelegramApi("123:SECRET-TOKEN", fetchFn),
    calls,
    /** Queue replies for the next calls to `method`. */
    reply(method: string, ...replies: Array<Reply | Error>) {
      scripted.set(method, [...(scripted.get(method) ?? []), ...replies]);
    },
    callsTo: (method: string) => calls.filter((c) => c.method === method).map((c) => c.params),
  };
}
