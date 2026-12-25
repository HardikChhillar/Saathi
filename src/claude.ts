// Asks Claude through the Claude Code login on this Mac. No API key is stored.
import { spawn } from "node:child_process";
import { tmpdir } from "node:os";

export type Ask = (o: { system: string; prompt: string; schema: object; web?: boolean }) => Promise<any>;
let busy = 0; const waiting: (() => void)[] = [];

/** At most three at once, so the Mac and the plan's limits are not flooded. */
export const ask: Ask = async (o) => {
  if (busy >= 3) await new Promise<void>((r) => waiting.push(r)); else busy++;
  try { return await run(o); } finally { const next = waiting.shift(); if (next) next(); else busy--; }
};

function run({ system, prompt, schema, web }: Parameters<Ask>[0]): Promise<any> {
  const tools = web ? ["--tools", "WebSearch,WebFetch", "--allowedTools", "WebSearch,WebFetch"] : ["--tools", ""];
  const args = ["-p", "--model", process.env.SAATHI_MODEL ?? "sonnet", "--output-format", "json", "--json-schema", JSON.stringify(schema), "--system-prompt", system, "--strict-mcp-config", "--setting-sources", "", "--disable-slash-commands", "--no-session-persistence", ...tools];
  const env = { ...process.env }; delete env.CLAUDECODE; delete env.CLAUDE_CODE_ENTRYPOINT;
  return new Promise((done, fail) => {
    const p = spawn("claude", args, { cwd: tmpdir(), env, timeout: 300_000 });
    let out = "", err = "";
    p.stdout.on("data", (d) => { out += d; }); p.stderr.on("data", (d) => { err += d; });
    p.on("error", () => fail(new Error("Claude Code was not found. Install it and sign in, then try again.")));
    p.on("close", () => {
      try {
        const r = JSON.parse(out);
        if (r.is_error || !r.structured_output) throw new Error(String(r.result || "Claude gave no usable answer.").slice(0, 300));
        done(r.structured_output);
      } catch (e) { fail(new Error(out ? (e as Error).message : `Claude did not answer. ${err.slice(0, 200)}`.trim())); }
    });
    p.stdin.on("error", () => {}); p.stdin.end(prompt);
  });
}
