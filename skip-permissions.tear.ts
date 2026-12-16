// Per-session permission toggles must only upgrade ask decisions for enabled
// sessions; deny and allow are never changed.
import { mock } from "bun:test";
import { assert, choice, host, test } from "@anomaly/tear/mbt";

mock.module("@opencode/plugin", () => ({
  Plugin: { define: <T>(value: T): T => value },
}));
const plugin = (await import("./skip-permissions.ts")).default;

type Session = "ses_1" | "ses_2";
type Act =
  | { op: "cmd"; session: Session; text: "on" | "off" | "status" }
  | { op: "eval"; session: Session; effect: "ask" | "allow" | "deny" };
type Reply = { ok: boolean; message?: string; effect?: string };
interface Snap { enabled1: boolean; enabled2: boolean }
interface State { enabled: Record<Session, boolean> }

const skipHost = host<{ store: Map<string, unknown>; commands: any[]; hook?: any }, Act, Reply, Snap>({
  async open() {
    const store = new Map<string, unknown>();
    const commands: any[] = [];
    let hook: any;
    const ctx: any = {
      storage: {
        get: async (key: string) => store.get(key),
        set: async (key: string, value: unknown) => void store.set(key, value),
        remove: async (key: string) => void store.delete(key),
      },
      command: { transform: (cb: any) => cb({ add: (definition: any) => commands.push(definition) }) },
      permission: { hook: async (_name: string, callback: any) => void (hook = callback) },
    };
    await (plugin as any).setup(ctx);
    return { store, commands, hook };
  },
  async act(app, action) {
    if (action.op === "cmd") {
      const command = app.commands.find((entry) => entry.name === "skip-permissions");
      try {
        await command.execute({ sessionID: action.session, prompt: { text: action.text } });
        return { ok: true };
      } catch (error) {
        return { ok: false, message: String(error) };
      }
    }
    const event: any = { sessionID: action.session, effect: action.effect };
    await app.hook(event);
    return { ok: true, effect: event.effect, message: event.message };
  },
  observe(app) {
    return { enabled1: app.store.get("skip-permissions/ses_1") === true, enabled2: app.store.get("skip-permissions/ses_2") === true };
  },
});

export default test<Act, State, { skip: typeof skipHost }>({
  id: "skip-permissions-sessions",
  description: "per-session toggle only upgrades ask for that session",
  maxSteps: 12,
  hosts: { skip: skipHost },
  state: () => ({ enabled: { ses_1: false, ses_2: false } }),
  choices() {
    return [
      choice<Act>({ op: "cmd", session: "ses_1", text: "on" }, 2),
      choice<Act>({ op: "cmd", session: "ses_1", text: "off" }),
      choice<Act>({ op: "cmd", session: "ses_1", text: "status" }),
      choice<Act>({ op: "cmd", session: "ses_2", text: "on" }),
      choice<Act>({ op: "cmd", session: "ses_2", text: "off" }, 2),
      choice<Act>({ op: "eval", session: "ses_1", effect: "ask" }, 2),
      choice<Act>({ op: "eval", session: "ses_2", effect: "ask" }, 2),
      choice<Act>({ op: "eval", session: "ses_1", effect: "deny" }),
      choice<Act>({ op: "eval", session: "ses_1", effect: "allow" }),
    ];
  },
  act(w, a) {
    w.hosts.skip.send(a);
  },
  reply(w, sent, reply) {
    const r = reply as Reply;
    if (sent.action.op === "cmd") {
      assert(!r.ok && typeof r.message === "string", "command-surfaces", "command should surface output as an error");
      if (sent.action.text === "on") w.state.enabled[sent.action.session] = true;
      if (sent.action.text === "off") w.state.enabled[sent.action.session] = false;
      return;
    }
    const expected =
      sent.action.effect === "ask" && w.state.enabled[sent.action.effect === "ask" ? sent.action.session : sent.action.session]
        ? "allow"
        : sent.action.effect;
    assert(r.effect === expected, "permission-effect", `${sent.action.session} ${sent.action.effect} -> ${r.effect}, expected ${expected}`);
  },
  check(w) {
    assert(
      w.snapshots.skip.enabled1 === w.state.enabled.ses_1 && w.snapshots.skip.enabled2 === w.state.enabled.ses_2,
      "stored-toggle-matches",
      `snapshot=${JSON.stringify(w.snapshots.skip)} state=${JSON.stringify(w.state.enabled)}`,
    );
  },
});
