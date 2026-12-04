// Fake backend for headless UI checks (Playwright). Loaded only with ?mock=1.
import { mockIPC, mockWindows } from "@tauri-apps/api/mocks";
import { emit } from "@tauri-apps/api/event";
import type { ModelSettings as ModelSettingsT, ModelSave, Preset } from "./ipc";
import type { CatalogItem, CatalogView, ReminderItem, UsageView } from "./ipc";
import { normalize, type AvatarConfig } from "./avatar/avatars";
import type { ActivityItem, AgentAsk, AgentChatLine, AgentSession, AgentSettings, Approval, BarCue, ChatEmit, ConnectorsView, GoogleState, MailConfig, MemorySettings, MemoryView, Message, Proposal, RemoteServer, ToolMode, UpdateView, VoiceConfig, VoiceStatus, VoiceView } from "./ipc";

const row = (id: number, role: Message["role"], content: string): Message => ({
  id, role, kind: "chat", content, tool_steps: [], tokens: null, status: "done", session_id: 1, created_at: "",
});

export function installMocks(label: string) {
  mockWindows(label);
  const history: Message[] = [row(1, "user", "hello"), row(2, "assistant", "Hi! I am bleep.")];
  let next = 3;
  const w = window as unknown as { __decideCalls: number };
  w.__decideCalls = 0;
  let card: Approval | null = null;
  // ?allowed=a,b starts with those tools always allowed.
  const allowed = new Set<string>((new URLSearchParams(window.location.search).get("allowed") ?? "").split(",").filter(Boolean));
  const q = new URLSearchParams(window.location.search);
  const calls: string[] = [];
  // ?avatar=puff:plush:FF4FA3 starts with that buddy.
  const [avKind, avFinish, avColor] = (q.get("avatar") ?? "").split(":");
  let avatar: AvatarConfig = normalize(avKind ? { kind: avKind as AvatarConfig["kind"], finish: avFinish as AvatarConfig["finish"], color: avColor ? `#${avColor}` : undefined } : undefined);
  (window as unknown as { __calls: string[] }).__calls = calls;
  const cueKind = q.get("cue");
  const mins = cueKind === "ten" ? 8 : 42;
  const cue: BarCue | null = cueKind
    ? {
        key: "m1@x:hour", kind: cueKind === "ten" ? "ten_min" : "hour", event_id: "m1",
        title: cueKind === "long" ? "Quarterly planning with the platform, design, data and growth teams plus partners from the vendor side, room 4B" : "Design review",
        start: new Date(Date.now() + mins * 60_000).toISOString(), end: new Date(Date.now() + (mins + 30) * 60_000).toISOString(),
        meet_link: cueKind === "nolink" ? null : "https://meet.google.com/abc-defg-hij", attendees: ["priya@example.com"],
      }
    : null;
  const gq = q.get("g");
  // setup: no app at all. builtin: bleep's app. own/ready/expired/connected: the user's own app.
  const own = !!gq && !["setup", "builtin"].includes(gq);
  let google: GoogleState = {
    client_id: own ? "cid.apps.googleusercontent.com" : "",
    has_secret: own,
    status: gq === "connected" ? { state: "connected", account: "me@example.com" } : gq && gq !== "setup" ? { state: "needs_sign_in" } : { state: "needs_setup" },
    expired: gq === "expired",
    builtin: gq !== "setup",
    using_own: own,
  };
  let mail: MailConfig = { vips: [], muted: ["noisy@x.example"], suggested_mutes: ["bills@city.example"] };
  const activity: ActivityItem[] = [
    { kind: "model", name: "triage", detail: "small", ok: false, at: "2026-11-12T10:05:00.000Z" },
    { kind: "approval", name: "calendar_create", detail: "declined", ok: true, at: "2026-11-12T10:04:00.000Z" },
    { kind: "tool", name: "calendar_list", detail: "{}", ok: true, at: "2026-11-12T10:03:00.000Z" },
  ];
  const minsAgo = (m: number) => new Date(Date.now() - m * 60_000).toISOString();
  const sess = (id: string, tool: AgentSession["tool"], project: string, state: AgentSession["state"], last_ask: string | null, m: number): AgentSession =>
    ({ id, tool, project, title: null, transcript_path: null, state, last_ask, updated: minsAgo(m) });
  const askRow = (id: number, session_id: string, summary: string, decision: AgentAsk["decision"], rule: string | null, rpc_id: string | null): AgentAsk =>
    ({ id, session_id, kind: "permission", summary, payload: {}, checks: [], decision, rule, rpc_id, created_at: minsAgo(3), decided_at: decision === "queued" ? null : minsAgo(2) });
  let sessions: AgentSession[] = q.has("agents")
    ? [
        sess("claude:a", "claude", "/Users/me/code/shop", "waiting", "wants to run git push --force", 4),
        sess("codex:b", "codex", "/Users/me/code/api", "waiting", "wants to run rm -rf dist", 2),
        sess("claude:c", "claude", "/Users/me/code/blog", "running", null, 1),
        sess("codex:d", "codex", "/Users/me/code/cli", "done", null, 30),
      ]
    : [];
  let asks: AgentAsk[] = q.has("agents")
    ? [
        askRow(21, "codex:b", "wants to run rm -rf dist", "queued", null, "1"),
        askRow(20, "claude:a", "wants to run git push --force", "queued", null, null),
        askRow(19, "claude:c", "wants to run npm test", "auto", "npm test", null),
      ]
    : [];
  // ?answers=1: Claude Code asks bleep can answer: a permission, a choice, and a reply.
  let held: number[] = [];
  let replyable: string[] = [];
  const chats: Record<string, AgentChatLine[]> = {};
  if (q.has("answers")) {
    sessions = [
      { ...sess("claude:e", "claude", "/Users/me/code/landing", "waiting", "Which database should the waitlist use?", 1), title: "Add a waitlist form" },
      { ...sess("claude:f", "claude", "/Users/me/code/bleep", "waiting", "Should I also update the README?", 3), title: "Rename the hook flag" },
      ...sessions,
    ];
    asks = [
      { ...askRow(23, "claude:f", "Should I also update the README?", "queued", null, null), kind: "question", payload: { question: "Renamed the flag in all 4 files and the tests pass. Should I also update the README?" } },
      { ...askRow(22, "claude:e", "Which database should the waitlist use?", "queued", null, null), kind: "question", payload: { tool_name: "AskUserQuestion", cwd: "/Users/me/code/landing", questions: [
        { question: "Which database should the waitlist use?", header: "Database", multiSelect: false, options: [{ label: "Neon Postgres", description: "Free tier, works with Vercel" }, { label: "Upstash Redis", description: "Simple list, no schema" }] },
        { question: "What should the form collect?", header: "Fields", multiSelect: true, options: [{ label: "Email", description: "" }, { label: "Name", description: "" }, { label: "Company", description: "" }] },
      ] } },
      ...asks.map((a) => (a.id === 20 ? { ...a, payload: { tool_name: "Bash", command: "git push --force origin main", paths: [], cwd: "/Users/me/code/shop" }, checks: ['matches "git push"'] } : a)),
    ];
    held = [20, 22];
    replyable = ["claude:f"];
    chats["claude:e"] = [
      { role: "user", text: "Add a waitlist form to the landing page. Store the emails somewhere free." },
      { role: "assistant", text: "I'll add the form under the hero. First I'll look at how the page is built." },
      { role: "tool", text: "Read: page.tsx" },
      { role: "tool", text: "Bash: ls components" },
      { role: "assistant", text: "The page is a **Next.js** app on Vercel. The form is easy:\n\n- one `<input type=email>`\n- a server action that saves it\n\nFor storage there are two good free options. <b>raw html stays text</b>" },
      { role: "tool", text: "AskUserQuestion: Which database should the waitlist use?" },
    ];
    chats["claude:f"] = [
      { role: "user", text: "Rename --wait to --hold in bleep-hook and everywhere it is used." },
      { role: "tool", text: "Grep: --wait" },
      { role: "tool", text: "Edit: main.rs" },
      { role: "tool", text: "Edit: install.rs" },
      { role: "tool", text: "Bash: cargo test" },
      { role: "assistant", text: "Renamed the flag in all 4 files and the tests pass. Should I also update the README?" },
    ];
    // ?long=1: a long reply with lists, code and a table, as a real Claude Code turn ends.
    if (q.has("long")) {
      chats["claude:f"].push({ role: "assistant", text: "## What I fixed\n\n- **The context window was lost in the rebuild.** The old Claude runtime reported the model's window (1M for Sonnet). My new adapter did not, so a fresh install would fall back to 200K and compact at 160K. Your `config.toml` files already have 1M saved.\n  - The adapter now reads the window from each Claude Code reply and passes it to compaction. A new test covers this.\n- **Two stale comments:** one was left over from the tool-change code. The other said compaction prompts go as a command-line argument, but they now go on stdin.\n\n| Part | API mode | Claude Code mode |\n|---|---|---|\n| **Loop** | Ours ([agent.rs](app/src-tauri/src/runtime/api/agent.rs)) | Ours, with a very_long_identifier_that_does_not_wrap_at_all_in_the_cell |\n\n```bash\ncd app/src-tauri && cargo test --lib runtime::claude::adapter::tests::live_step_calls_a_tool -- --ignored --nocapture\n```\n\nThe runtime, chat, compaction and config tests pass. Should I ship the branch now (commit, PR, merge), or hold it?" });
    }
    chats["claude:a"] = [
      { role: "user", text: "Rebase my branch on main and push it." },
      { role: "tool", text: "Bash: git rebase origin/main" },
      { role: "assistant", text: "Rebased cleanly. The branch was pushed before, so this needs a force push." },
      { role: "tool", text: "Bash: git push --force origin main" },
    ];
  }
  let agentSet: AgentSettings = { claude_hooks: false, codex_notify: false, codex_running: true, auto_approve: false, screenshot_check: true, codex_watch: false, auto_answer: "shadow", rules_path: "/Users/me/.bleep/agent-rules.toml" };
  // ?memory=1: facts, suggestions, a compaction divider and a nearly full chat.
  const memOn = q.has("memory");
  // ?update=new: a newer release is out. Otherwise bleep is up to date.
  let upd: UpdateView = { current: "0.2.0", auto_install: q.get("update_auto") !== "0", last_checked: null, phase: { state: "idle" } };
  const setUpd = (phase: UpdateView["phase"]) => {
    upd = { ...upd, phase };
    void emit("update://changed", upd);
    return upd;
  };
  // ?pinged=1: a droid bubble that was saved to the chat.
  // ?offer=linear: the last answer offered a connector that is off.
  const offer = q.get("offer");
  if (offer) history.push({ ...row(3, "user", "what is on my board?"), }, { ...row(4, "assistant", "Linear is off. Turn it on here and ask again."), tool_steps: [{ id: "t1", name: "connector_offer", args: { id: offer }, ok: true, preview: null }] });
  // ?fresh=1: an empty chat. ?long=1: enough history to scroll.
  if (q.has("fresh")) history.length = 0;
  if (q.has("long")) {
    for (let i = 0; i < 15; i++) history.push(row(next++, "user", `question ${i}`), row(next++, "assistant", `A longer answer number ${i}, with enough words to take a couple of lines in the panel.`));
  }
  if (q.get("pinged")) history.push({ ...row(history.length + 1, "system", "Design review in 1 hour"), kind: "ping" });
  if (memOn) history.push({ ...row(3, "system", "Compacted 250K into a 3K summary. Facts saved to memory."), kind: "divider" });
  if (memOn) next = 4;
  let memView: MemoryView = {
    files: [
      { file: "USER.md", facts: memOn ? ["My name is Aviroop"] : [] },
      { file: "RULES.md", facts: [] },
      { file: "MEMORY.md", facts: memOn ? ["Sync means my 1:1 with Priya", "Standup is at 10:00"] : [] },
    ],
    size: memOn ? 120 : 0,
    budget: 12_000,
  };
  let sugs: Proposal[] = memOn
    ? [
        { id: 1, fact: "You pay bills the evening they are due", source: "nightly", status: "pending", created_at: "" },
        { id: 2, fact: "Priya leads the design team", source: "compaction", status: "pending", created_at: "" },
      ]
    : [];
  // ?connectors=1: one connected server with three tools, one that needs sign-in.
  const connOn = q.has("connectors");
  const dayblocks = (): RemoteServer => ({
    name: "dayblocks", url: "https://dayblocks.vercel.app/api/mcp", auth: "oauth", enabled: true,
    status: { state: "connected", account: "dayblocks.vercel.app" },
    tools: [
      { name: "list_tasks", description: "List open tasks for a day.", mode: "auto", default_mode: "auto", skipped: null },
      { name: "move_task", description: "Move a task to another day.", mode: "ask", default_mode: "ask", skipped: null },
      { name: "delete_everything_in_the_account_forever_and_ever_please", description: "", mode: "ask", default_mode: "ask", skipped: "Its name is too long." },
    ],
  });
  let servers: RemoteServer[] = connOn
    ? [dayblocks(), { name: "wiki", url: "https://mcp.example.com/mcp", auth: "token", enabled: true, status: { state: "needs_sign_in" }, tools: [] }]
    : [];
  let cancelAdd: (() => void) | null = null;
  // The marketplace: ?catalog=on has Gmail and Calendar on and connected.
  const catOn = q.get("catalog") === "on";
  const cat = (id: string, name: string, blurb: string, kind: CatalogItem["kind"], token = false): CatalogItem => {
    const on = catOn && (id === "gmail" || id === "calendar");
    return { id, name, blurb, kind, token, on, status: on ? { state: "connected", account: "me@example.com" } : { state: "needs_sign_in" }, tools: 0 };
  };
  let catalog: CatalogItem[] = [
    cat("gmail", "Gmail", "Sorts your mail, finds bills and drafts replies. Sending always asks you first.", "google"),
    cat("calendar", "Google Calendar", "Your meetings, the meeting bar, and event changes after you approve.", "google"),
    cat("drive", "Google Drive", "Finds and reads your Docs, Sheets, Slides and text files. Read only.", "google"),
    cat("files", "Files on this Mac", "Lists, finds, greps and reads files in Documents, Desktop and Downloads. Commands ask you first.", "local"),
    cat("linear", "Linear", "Your issues and projects. Changes ask you first.", "remote"),
    cat("notion", "Notion", "Your pages and databases. Changes ask you first.", "remote"),
    cat("github", "GitHub", "Repos, issues and pull requests. Needs a personal access token.", "remote", true),
  ];
  const catView = (): CatalogView => ({ items: catalog, always_on: ["Date and time", "Memory", "Reminders"] });
  const connView = (): ConnectorsView => ({
    builtin: [
      { id: "gmail", label: "Gmail", status: { state: "connected", account: "me@example.com" } },
      { id: "calendar", label: "Google Calendar", status: { state: "connected", account: "me@example.com" } },
      { id: "memory", label: "Memory", status: { state: "connected", account: "this Mac" } },
      { id: "bleep", label: "Date and time", status: { state: "connected", account: "this Mac" } },
    ],
    servers,
  });
  // ?model=1: bleep runs on OpenRouter with a saved key. Default: Claude Code, no keys.
  const modelOn = q.has("model");
  const pre = (id: string, label: string, base_url: string, needs_key: boolean, main = "", small = ""): Preset => ({ id, label, wire: id === "anthropic" ? "anthropic" : "open_ai", base_url, needs_key, key_url: needs_key ? `https://keys.example.com/${id}` : "", main, small, max_completion_tokens: false, free: !needs_key && id !== "custom" });
  let model: ModelSettingsT = {
    runtime: modelOn ? "api" : "claude",
    tiers: { main: "sonnet", small: "haiku" },
    api: { provider: "openrouter", base_url: "https://openrouter.ai/api/v1", main: modelOn ? "anthropic/claude-sonnet-4.5" : "", small: modelOn ? "google/gemini-2.5-flash" : "", daily_cap_usd: 1 },
    presets: [pre("anthropic", "Anthropic", "https://api.anthropic.com", true, "claude-sonnet-5-5", "claude-haiku-5-5"), pre("openrouter", "OpenRouter", "https://openrouter.ai/api/v1", true), pre("ollama", "Ollama (on this Mac)", "http://localhost:11434/v1", false), pre("custom", "Other (OpenAI-compatible)", "", false)],
    keys: modelOn ? ["openrouter"] : [],
  };
  const spendCost = modelOn ? 0.42 : 0;
  let memSet: MemorySettings = { compact_at: 250_000, threshold: 250_000, window: 1_000_000, nightly: "22:00" };
  const bubble = q.get("bubble");
  const ping = q.get("ping");
  const remBubble = q.get("remind");
  if (bubble) setTimeout(() => emit("bubble://text", { text: bubble, ping_id: ping ? Number(ping) : null, reminder_id: remBubble ? Number(remBubble) : null }), 200);
  // Usage (?usage=1 fills it; ?usage=empty has no calls) and reminders (?rem=1 seeds three).
  const localAt = (mins: number) => {
    const d = new Date(Date.now() + mins * 60_000);
    const p2 = (n: number) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}T${p2(d.getHours())}:${p2(d.getMinutes())}`;
  };
  let rems: ReminderItem[] = q.has("rem")
    ? [
        { id: 1, text: "Pay the electricity bill", due: localAt(-5), next: localAt(-5), repeat: "none", status: "fired", snoozed: false },
        { id: 2, text: "Call mom", due: localAt(120), next: localAt(120), repeat: "none", status: "scheduled", snoozed: false },
        { id: 3, text: "Stand up and stretch", due: localAt(24 * 60), next: localAt(24 * 60), repeat: "weekdays", status: "scheduled", snoozed: false },
      ]
    : [];
  let remNext = 10;
  const usageFor = (days: number): UsageView => {
    const empty = q.get("usage") === "empty";
    const heat = Array.from({ length: 7 }, (_, d) => Array.from({ length: 24 }, (_, h) => (empty || d > 4 || h < 8 || h > 19 ? 0 : ((d * 7 + h * 3) % 6)) + (h === 9 && !empty ? 5 : 0)));
    const daily = Array.from({ length: days }, (_, i) => {
      const d = new Date(Date.now() - (days - 1 - i) * 86_400_000);
      const p2 = (n: number) => String(n).padStart(2, "0");
      const tokens: Record<string, number> = empty ? {} : { chat: 40_000 + ((i * 17_000) % 90_000), triage: (i % 3) * 6_000, compaction: i === days - 2 ? 30_000 : 0 };
      return { day: `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`, calls: empty ? 0 : 12 + (i % 5), tokens: Object.fromEntries(Object.entries(tokens).filter(([, n]) => n > 0)) };
    });
    return {
      days, calls: empty ? 0 : 84 * days, failed: empty ? 0 : 2, tokens_in: empty ? 0 : 1_240_000, tokens_out: empty ? 0 : 38_000,
      cost: q.get("usage") === "api" ? 0.42 : null, unpriced: 0, heat, daily,
      purposes: empty ? [] : ["chat", "triage", "compaction"],
      models: empty ? [] : [
        { runtime: "claude", model: "sonnet", calls: 60 * days, tokens_in: 1_200_000, tokens_out: 36_000, cost: null },
        { runtime: "claude", model: "haiku", calls: 24 * days, tokens_in: 40_000, tokens_out: 2_000, cost: null },
      ],
      tools: empty ? [] : [{ tool: "calendar_list", calls: 31, failed: 0 }, { tool: "gmail_search", calls: 18, failed: 1 }, { tool: "reminder_create", calls: 6, failed: 0 }],
      agents: { auto: empty ? 0 : 14, approved: empty ? 0 : 5, denied: empty ? 0 : 1, answered: 0, expired: 0, queued: 0 },
    };
  };
  const later = (ms: number, f: () => void) => setTimeout(f, ms);
  const chatEv = (id: number, event: ChatEmit["event"]) => emit("chat://event", { message_id: id, event });
  // Voice: ?voice=on starts with the wake word on and listening. Tests drive events with __voice.
  let voiceCfg: VoiceConfig = { wake: q.get("voice") === "on", phrase: "hey bleep", sensitivity: "normal", mic: "", speak: true, speaker: "", voice: "" };
  let voiceSt: VoiceStatus = { phase: voiceCfg.wake ? "listening" : "off", detail: "", mic: voiceCfg.wake ? "MacBook Air Microphone" : null, level: 0.05, last_heard: null, progress: null };
  const voiceView = (): VoiceView => ({
    config: voiceCfg, status: voiceSt, model_ready: true, model_mb: 66,
    mics: ["MacBook Air Microphone", "AirPods Pro"], default_mic: "MacBook Air Microphone",
    speakers: [{ id: "81", name: "MacBook Air Speakers" }, { id: "73", name: "AirPods Pro" }],
    voices: [{ name: "Daniel (English (UK))", locale: "en_GB" }, { name: "Samantha", locale: "en_US" }],
  });
  (window as unknown as { __voice: (e: unknown) => void }).__voice = (e) => void emit("voice://event", e);
  // Tests fade the avatar with __faded, as a fullscreen video would.
  (window as unknown as { __faded: (on: boolean) => void }).__faded = (on) => void emit("droid://faded", on);
  mockIPC(
    (cmd, args) => {
      const a = (args ?? {}) as Record<string, unknown>;
      switch (cmd) {
        case "chat_history":
          return a.beforeId ? [] : history;
        case "runtime_health": {
          // ?health=none: Claude Code missing. ?health=signin: installed, not signed in for bleep.
          const hq = q.get("health");
          return { runtime: "claude", installed: hq !== "none", version: hq === "none" ? null : "2.1.319", version_ok: hq !== "none", signed_in: !hq, plan: hq ? null : "pro", hint: null };
        }
        case "open_claude_login":
        case "setup_finish":
          calls.push(cmd);
          return null;
        case "chat_send": {
          if (a.text === "fail please") throw "bleep could not start the reply. Send again to continue.";
          next += 2;
          const id = next;
          if (String(a.text).includes("break")) {
            later(100, () => chatEv(id, { type: "text_delta", text: "Here is half" }));
            later(150, () => chatEv(id, { type: "error", message: "Claude Code stopped responding. Send again to continue.", retryable: true }));
            later(200, () => chatEv(id, { type: "done", runtime_session_id: null }));
            return id;
          }
          if (String(a.text).includes("slow")) {
            // Streams a little, then hangs until Stop.
            later(100, () => chatEv(id, { type: "tool_start", id: "t1", name: "calendar_list", args: {} }));
            later(200, () => chatEv(id, { type: "text_delta", text: "Let me look at your" }));
            return id;
          }
          if (String(a.text).includes("markdown")) {
            const md = "**Done.** Here is your day:\n\n- Standup at 10:00\n- Design review at 3:00\n\nI used `calendar_list`. See [the agenda](https://example.com/agenda).\n\n<img src=x onerror=alert(1)>";
            later(100, () => chatEv(id, { type: "text_delta", text: md }));
            later(200, () => chatEv(id, { type: "done", runtime_session_id: "s1" }));
            return id;
          }
          if (String(a.text).includes("remember")) {
            card = {
              id: 51, tool: "memory_promote", status: "pending", turn_message_id: id, result: null, created_at: "", decided_at: null,
              payload: { fact: "Sync means my 1:1 with Priya", file: "MEMORY.md" },
            };
            const c = card;
            later(100, () => chatEv(id, { type: "tool_start", id: "t2", name: "memory_promote", args: { fact: "Sync means my 1:1 with Priya" } }));
            later(200, () => emit("approval://changed", c));
            return id;
          }
          if (String(a.text).includes("rent")) {
            card = {
              id: 50, tool: "calendar_create", status: "pending", turn_message_id: id, result: null, created_at: "", decided_at: null,
              payload: { title: "Pay rent", start: "2026-11-12T18:00:00+05:30", end: "2026-11-12T18:30:00+05:30", all_day: false, location: null, description: null, attendees: [], reminder_minutes: null, time_zone: "Asia/Kolkata", send_invites: false },
            };
            const c = card;
            later(100, () => chatEv(id, { type: "tool_start", id: "t2", name: "calendar_create", args: { title: "Pay rent" } }));
            later(200, () => emit("approval://changed", c));
            return id;
          }
          const steps: ChatEmit["event"][] = [
            { type: "tool_start", id: "t1", name: "bleep_now", args: {} },
            { type: "tool_result", id: "t1", ok: true, preview: "{}" },
            { type: "text_delta", text: "It is 8:05 PM in Tokyo." },
            { type: "usage", input: 1200, output: 14 },
            ...(memOn ? [{ type: "context", used: 215_000, window: 1_000_000 } as const] : []),
            { type: "done", runtime_session_id: "s1" },
          ];
          steps.forEach((event, i) => setTimeout(() => emit("chat://event", { message_id: id, event }), 150 * (i + 1)));
          return id;
        }
        case "google_state":
          return google;
        case "google_save_client":
          calls.push(`google_save_client:${a.clientId}`);
          google = { ...google, client_id: String(a.clientId), has_secret: true, using_own: true, status: { state: "needs_sign_in" } };
          return google;
        case "google_use_builtin":
          calls.push("google_use_builtin");
          google = { ...google, client_id: "", has_secret: false, using_own: false, status: { state: "needs_sign_in" } };
          return google;
        case "google_connect":
          return new Promise((ok, fail) =>
            setTimeout(() => {
              if (q.has("fail")) return fail("Sign-in was cancelled.");
              google = { ...google, status: { state: "connected", account: "me@example.com" }, expired: false };
              void emit("google://status", google.status);
              ok("me@example.com");
            }, 400),
          );
        case "google_disconnect":
          google = { ...google, status: { state: "needs_sign_in" } };
          return null;
        case "open_link":
          calls.push(`open_link:${a.which}`);
          return null;
        case "open_url":
          calls.push(`open_url:${a.url}`);
          return null;
        case "mail_settings":
          return mail;
        case "mail_set_lists": {
          const clean = (l: unknown) => [...new Set((l as string[]).map((x) => x.trim().toLowerCase()))];
          mail = { ...mail, vips: clean(a.vips), muted: clean(a.muted) };
          calls.push(`mail_set_lists:${mail.vips.join(",")}|${mail.muted.join(",")}`);
          return mail;
        }
        case "mail_resolve_suggestion": {
          calls.push(`mail_resolve_suggestion:${a.addr}:${a.mute}`);
          const addr = String(a.addr);
          mail = { ...mail, suggested_mutes: mail.suggested_mutes.filter((x) => x !== addr), muted: a.mute ? [...mail.muted, addr] : mail.muted };
          return mail;
        }
        case "activity_list":
          return activity;
        case "agents_list":
          return { sessions, asks, held, replyable };
        case "agents_chat":
          return chats[a.sessionId as string] ?? [];
        case "agents_choose": {
          calls.push(`agents_choose:${a.askId}:${JSON.stringify(a.answers)}`);
          if (!held.includes(a.askId as number)) throw "This ask is no longer waiting. It was answered somewhere else.";
          const ask = asks.find((x) => x.id === a.askId)!;
          held = held.filter((x) => x !== a.askId);
          asks = asks.map((x) => (x.id === ask.id ? { ...x, decision: "answered", decided_at: new Date().toISOString() } : x));
          sessions = sessions.map((x) => (x.id === ask.session_id ? { ...x, state: "running", last_ask: null } : x));
          later(20, () => void emit("agents://changed", {}));
          return null;
        }
        case "agents_reply": {
          calls.push(`agents_reply:${a.sessionId}:${a.text}`);
          if (!replyable.includes(a.sessionId as string)) throw "This session does not take a reply now. Answer in the terminal.";
          replyable = replyable.filter((x) => x !== a.sessionId);
          asks = asks.map((x) => (x.session_id === a.sessionId && x.decision === "queued" ? { ...x, decision: "answered", decided_at: new Date().toISOString() } : x));
          sessions = sessions.map((x) => (x.id === a.sessionId ? { ...x, state: "running", last_ask: null } : x));
          later(20, () => void emit("agents://changed", {}));
          return null;
        }
        case "agents_keep":
          calls.push(`agents_keep:${a.askId}`);
          asks = asks.map((x) => (x.id === a.askId ? { ...x, payload: { ...x.payload, kept: true } } : x));
          later(20, () => void emit("agents://changed", {}));
          return null;
        case "agents_decide": {
          calls.push(`agents_decide:${a.askId}:${a.approve}`);
          const ask = asks.find((x) => x.id === a.askId);
          if (!ask || ask.decision !== "queued") throw "This ask is no longer waiting.";
          if (!ask.rpc_id && !held.includes(ask.id)) throw "Answer this one in the terminal.";
          held = held.filter((x) => x !== ask.id);
          asks = asks.map((x) => (x.id === ask.id ? { ...x, decision: a.approve ? "approved" : "denied", decided_at: new Date().toISOString() } : x));
          sessions = sessions.map((x) => (x.id === ask.session_id ? { ...x, state: "running", last_ask: null } : x));
          later(20, () => void emit("agents://changed", {}));
          return null;
        }
        case "agents_settings":
          return agentSet;
        case "agents_install_claude":
        case "agents_remove_claude":
        case "agents_install_codex_notify":
        case "agents_remove_codex_notify": {
          calls.push(cmd);
          const on = cmd.includes("install");
          agentSet = cmd.includes("claude") ? { ...agentSet, claude_hooks: on } : { ...agentSet, codex_notify: on };
          return agentSet;
        }
        case "agents_set":
          calls.push(`agents_set:${a.autoApprove}:${a.screenshotCheck}:${a.codexWatch}:${a.autoAnswer}`);
          agentSet = { ...agentSet, auto_approve: !!a.autoApprove, screenshot_check: !!a.screenshotCheck, codex_watch: !!a.codexWatch, auto_answer: (a.autoAnswer as AgentSettings["auto_answer"]) ?? agentSet.auto_answer };
          return agentSet;
        case "agents_reveal_rules":
          calls.push(cmd);
          return null;
        case "bubble_not_useful":
          calls.push(`bubble_not_useful:${a.pingId}`);
          return null;
        case "bar_current":
          return cue;
        case "bar_prep":
        case "bar_snooze":
        case "bar_join":
        case "bar_dismiss":
        case "bubble_click":
        case "bubble_dismiss":
          calls.push(cmd);
          return null;
        case "approval_allowed":
          return [...allowed];
        case "approval_forget":
          allowed.delete(a.tool as string);
          return null;
        case "approval_decide": {
          w.__decideCalls += 1;
          if (a.always === true && a.approve === true && card) {
            allowed.add(card.tool);
            calls.push(`approval_decide:always:${card.tool}`);
          }
          if (!card || card.status !== "pending" || a.id !== card.id) throw "This card is no longer waiting.";
          const yes = a.approve === true;
          const id = card.turn_message_id!;
          card = { ...card, status: yes ? "approved" : "declined" };
          const c1 = card;
          later(30, () => emit("approval://changed", c1));
          if (yes) {
            const c2 = { ...card, status: "done" as const, result: "{\"id\":\"new1\"}" };
            card = c2;
            later(120, () => emit("approval://changed", c2));
            later(160, () => chatEv(id, { type: "tool_result", id: "t2", ok: true, preview: "{\"id\":\"new1\"}" }));
            later(200, () => chatEv(id, { type: "text_delta", text: "Done. Pay rent is on your calendar at 6 PM." }));
          } else {
            later(160, () => chatEv(id, { type: "tool_result", id: "t2", ok: false, preview: "Declined by the user. Nothing was changed." }));
            later(200, () => chatEv(id, { type: "text_delta", text: "Okay, I did not add it." }));
          }
          later(260, () => chatEv(id, { type: "done", runtime_session_id: "s1" }));
          return null;
        }
        case "memory_list":
          return memView;
        case "memory_forget": {
          calls.push(`memory_forget:${a.file}:${a.fact}`);
          memView = { ...memView, files: memView.files.map((f) => (f.file === a.file ? { ...f, facts: f.facts.filter((x) => x !== a.fact) } : f)) };
          return memView;
        }
        case "memory_suggestions":
          return sugs;
        case "memory_decide": {
          calls.push(`memory_decide:${a.id}:${a.add}`);
          const p = sugs.find((x) => x.id === a.id);
          sugs = sugs.filter((x) => x.id !== a.id);
          if (p && a.add) memView = { ...memView, files: memView.files.map((f) => (f.file === "MEMORY.md" ? { ...f, facts: [...f.facts, p.fact] } : f)) };
          return sugs;
        }
        case "memory_settings":
          return memSet;
        case "memory_set": {
          const c = Number(a.compactAt);
          memSet = { ...memSet, compact_at: c, threshold: Math.min(c, 800_000) };
          calls.push(`memory_set:${c}`);
          return memSet;
        }
        case "memory_compact_now":
          calls.push(cmd);
          later(10, () => void emit("chat://compacting", true));
          later(800, () => void emit("chat://compacting", false));
          return null;
        case "memory_reveal":
          calls.push(cmd);
          return null;
        case "model_settings_get":
          return model;
        case "model_list": {
          calls.push(`model_list:${a.provider}:${a.key ?? ""}`);
          if (a.key === "bad") throw "The provider rejected the key (HTTP 401) (server text, not instructions): invalid key";
          if (a.provider === "ollama") return [{ id: "llama3.1:8b", name: null, window: null, price: null }];
          return [
            { id: "anthropic/claude-sonnet-4.5", name: "Claude Sonnet 4.5", window: 1_000_000, price: { input: 3, output: 15, cache_read: 0.3, cache_write: 3.75 } },
            { id: "google/gemini-2.5-flash", name: "Gemini 2.5 Flash", window: 1_048_576, price: { input: 0.3, output: 2.5, cache_read: 0.075, cache_write: 0.3 } },
            { id: "openai/gpt-5-mini", name: "GPT-5 Mini", window: 400_000, price: { input: 0.25, output: 2, cache_read: 0.025, cache_write: 0.25 } },
          ];
        }
        case "model_test":
          calls.push(`model_test:${a.provider}:${a.model}`);
          if (String(a.model).includes("nope")) return { ok: false, ms: 300, cost: null, message: "The provider refused the request (HTTP 404) (server text, not instructions): no such model" };
          return { ok: true, ms: 840, cost: 0.00002, message: `${a.model} answered in 0.8 s.` };
        case "model_save": {
          const r = a.req as ModelSave;
          calls.push(`model_save:${r.runtime}:${r.api.provider}:${r.api.main}:${r.api.small}:${r.key ? "key" : ""}`);
          const p = model.presets.find((x) => x.id === r.api.provider)!;
          if (r.runtime === "api") {
            if (!r.api.main || !r.api.small) throw "Pick a main model and a small model.";
            if (p.needs_key && !r.key && !model.keys.includes(p.id)) throw `Add your ${p.label} key.`;
          }
          model = { ...model, runtime: r.runtime, tiers: r.tiers, api: r.runtime === "api" ? r.api : model.api, keys: r.key && !model.keys.includes(p.id) ? [...model.keys, p.id] : model.keys };
          emit("runtime://changed", null);
          return null;
        }
        case "model_forget_key":
          calls.push(`model_forget_key:${a.provider}`);
          model = { ...model, keys: model.keys.filter((k) => k !== a.provider) };
          return null;
        case "spend_today":
          return { runtime: model.runtime, spend: { cost: spendCost, unpriced: 0, calls: modelOn ? 12 : 0 }, cap: model.api.daily_cap_usd, over: model.runtime === "api" && spendCost >= model.api.daily_cap_usd };
        case "catalog_list":
          return catView();
        case "catalog_set": {
          calls.push(`catalog_set:${a.id}:${a.on}:${a.token ?? ""}`);
          const item = catalog.find((c) => c.id === a.id);
          if (!item) throw "No such connector.";
          if (a.on && item.token && !a.token && item.status.state !== "connected") throw `${item.name} needs a token. Paste one and turn it on again.`;
          if (a.on && q.get("catalog") === "fail") throw "Google sign-in failed: access_denied";
          catalog = catalog.map((c) =>
            c.id !== a.id ? c : { ...c, on: !!a.on, status: a.on ? { state: "connected", account: c.kind === "google" ? "me@example.com" : c.kind === "local" ? "this Mac" : `${c.id}.app` } : c.status, tools: a.on && c.kind === "remote" ? 12 : c.tools },
          );
          later(10, () => void emit("connectors://changed", {}));
          return catView();
        }
        case "connectors_list":
          return connView();
        case "remote_add": {
          const r = a.req as { url: string; name?: string | null; token?: string | null; client_id?: string | null };
          calls.push(`remote_add:${r.url}:${r.name ?? ""}:${r.client_id ?? ""}`);
          if (r.url.includes("down")) throw "Could not reach down. It could not be reached.";
          if (r.url.includes("noreg") && !r.client_id) return { kind: "needs_client_id" };
          if (r.url.includes("tokenonly") && !r.token) return { kind: "needs_token", message: "tokenonly needs sign-in, but it does not offer a sign-in bleep can use. Paste a token for it instead." };
          const name = r.name || new URL(r.url).hostname.split(".").find((l) => !["www", "api", "mcp", "app"].includes(l)) || "server";
          const added = (): RemoteServer => ({ name, url: r.url, auth: r.token ? "token" : r.url.includes("oauth") ? "oauth" : "none", enabled: true, status: { state: "connected", account: new URL(r.url).hostname }, tools: [{ name: "ask", description: "Ask a question.", mode: "ask", default_mode: "ask", skipped: null }] });
          if (r.url.includes("slow")) {
            return new Promise((resolve, reject) => {
              const t = setTimeout(() => {
                servers = [...servers, added()];
                resolve({ kind: "added", ...added() });
              }, 1500);
              cancelAdd = () => {
                clearTimeout(t);
                reject("Sign-in was cancelled.");
              };
            });
          }
          servers = [...servers, added()];
          return { kind: "added", ...added() };
        }
        case "remote_cancel_sign_in":
          calls.push(cmd);
          if (cancelAdd) {
            cancelAdd();
            cancelAdd = null;
            return true;
          }
          return false;
        case "remote_set_tool": {
          calls.push(`remote_set_tool:${a.name}:${a.tool}:${a.mode ?? "default"}`);
          servers = servers.map((sv) => (sv.name !== a.name ? sv : { ...sv, tools: sv.tools.map((t) => (t.name !== a.tool ? t : { ...t, mode: (a.mode as ToolMode | null) ?? t.default_mode })) }));
          later(10, () => void emit("connectors://changed", {}));
          return null;
        }
        case "remote_remove":
          calls.push(`remote_remove:${a.name}`);
          servers = servers.filter((sv) => sv.name !== a.name);
          later(10, () => void emit("connectors://changed", {}));
          return null;
        case "remote_refresh":
        case "remote_sign_in":
          calls.push(`${cmd}:${a.name}`);
          if (cmd === "remote_sign_in") servers = servers.map((sv) => (sv.name !== a.name ? sv : { ...sv, status: { state: "connected", account: "mcp.example.com" } }));
          later(10, () => void emit("connectors://changed", {}));
          return null;
        case "chat_context":
          return { used: q.has("ctxhigh") ? 215_000 : memOn ? 120_000 : null, threshold: memSet.threshold, window: memSet.window };
        case "avatar_get":
          return avatar;
        case "avatar_set": {
          avatar = normalize(a.config as AvatarConfig);
          calls.push(`avatar_set:${avatar.kind}:${avatar.color}:${avatar.finish}${avatar.fade_for_video ? "" : ":nofade"}${avatar.chat_style === "popup" ? ":popup" : ""}`);
          later(5, () => void emit("avatar://changed", avatar));
          return avatar;
        }
        case "usage_summary":
          calls.push(`usage_summary:${a.days}`);
          return usageFor(Number(a.days));
        case "reminders_list":
          return rems;
        case "reminder_add": {
          calls.push(`reminder_add:${a.text}:${a.at}:${a.repeat}`);
          const r: ReminderItem = { id: remNext++, text: String(a.text), due: String(a.at), next: String(a.at), repeat: a.repeat as ReminderItem["repeat"], status: "scheduled", snoozed: false };
          rems = [...rems, r].sort((x, y) => (x.status === "fired" ? -1 : y.status === "fired" ? 1 : x.next.localeCompare(y.next)));
          return r;
        }
        case "reminder_done":
          calls.push(`reminder_done:${a.id}`);
          rems = rems.map((r) => (r.id === a.id ? { ...r, status: r.repeat === "none" ? "done" : "scheduled" } : r));
          return null;
        case "reminder_snooze":
          calls.push(`reminder_snooze:${a.id}:${a.minutes}`);
          rems = rems.map((r) => (r.id === a.id ? { ...r, status: "scheduled", snoozed: true, next: localAt(Number(a.minutes)) } : r));
          return null;
        case "reminder_delete":
          calls.push(`reminder_delete:${a.id}`);
          rems = rems.filter((r) => r.id !== a.id);
          return null;
        case "voice_settings":
          return voiceView();
        case "voice_status":
          return voiceSt;
        case "voice_set": {
          const c = a.config as VoiceConfig;
          const phrase = c.phrase.trim().toLowerCase().replace(/[^a-z0-9' ]/g, "").replace(/\s+/g, " ");
          if (phrase.replace(/[^a-z]/g, "").length < 4) throw "Use a phrase with at least 4 letters.";
          calls.push(`voice_set:${c.wake}:${phrase}:${c.mic}:${c.sensitivity}:${c.speak}:${c.speaker}:${c.voice}`);
          voiceCfg = { ...c, phrase };
          voiceSt = c.wake ? { ...voiceSt, phase: "listening", mic: c.mic || "MacBook Air Microphone" } : { ...voiceSt, phase: "off", mic: null };
          return voiceView();
        }
        case "voice_speak":
          calls.push(`voice_speak:${a.text}`);
          return null;
        case "voice_stop_speaking":
          return null;
        case "voice_listen":
          calls.push(`voice_listen:${a.on}`);
          if (voiceSt.phase !== "listening") return false;
          if (a.on) emit("voice://event", { kind: "wake" });
          return true;
        case "chat_stop":
          calls.push("chat_stop");
          return true;
        case "voice_test_speaker":
          calls.push(`voice_test_speaker:${a.voice}:${a.speaker}`);
          return null;
        case "update_state":
          return upd;
        case "update_check": {
          calls.push(cmd);
          upd = { ...upd, last_checked: new Date().toISOString() };
          if (q.get("update") !== "new") return setUpd({ state: "up_to_date" });
          if (!upd.auto_install) return setUpd({ state: "available", version: "0.3.0", notes: "- Auto-update from Settings" });
          setUpd({ state: "downloading", version: "0.3.0", done: 50, total: 100 });
          return setUpd({ state: "ready", version: "0.3.0" });
        }
        case "update_install":
          calls.push(cmd);
          return upd.phase.state === "available" ? setUpd({ state: "ready", version: upd.phase.version }) : upd;
        case "update_set_auto":
          calls.push(`update_set_auto:${a.on}`);
          upd = { ...upd, auto_install: !!a.on };
          return upd;
        case "update_restart":
          calls.push(cmd);
          return null;
        case "settings_open":
          calls.push(`settings_open:${a.section ?? ""}`);
          return null;
        default:
          return null;
      }
    },
    { shouldMockEvents: true },
  );
}
