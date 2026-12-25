// The small language model on this Mac. Nothing here leaves the machine.
const HOST = "http://127.0.0.1:11434";
export const LOCAL_MODEL = process.env.SAATHI_LOCAL_MODEL ?? "qwen2.5:3b";
export type Small = (o: { system: string; prompt: string; schema: object; tokens?: number }) => Promise<any | null>;

let line: Promise<unknown> = Promise.resolve();

/** One question at a time, because the Mac has little memory. Returns null when the model cannot help. */
export const small: Small = (o) => {
  const mine = line.then(async () => {
    try {
      const res = await fetch(`${HOST}/api/chat`, { method: "POST", signal: AbortSignal.timeout(150_000), body: JSON.stringify({ model: LOCAL_MODEL, stream: false, format: o.schema, keep_alive: "3m", options: { temperature: 0.2, num_ctx: 4096, num_predict: o.tokens ?? 400 }, messages: [{ role: "system", content: o.system }, { role: "user", content: o.prompt }] }) });
      if (!res.ok) return null;
      return JSON.parse((await res.json() as any).message.content);
    } catch { return null; }
  });
  line = mine;
  return mine;
};
export async function localModelReady(): Promise<boolean> {
  try { const r = await fetch(`${HOST}/api/tags`, { signal: AbortSignal.timeout(1500) }); return ((await r.json()) as any).models.some((m: any) => m.name === LOCAL_MODEL); } catch { return false; }
}
