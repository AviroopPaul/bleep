import { useState } from "react";
import { api } from "../ipc";
import { Avatar, useAvatar } from "../avatar/Avatar";
import { BUDDIES, FINISHES, PALETTE, buddy, finishOf, switchKind, type AvatarConfig, type ChatStyle, type Mood } from "../avatar/avatars";

const CHAT_STYLES: { id: ChatStyle; name: string; note: string }[] = [
  { id: "popup", name: "Pop-up", note: "A small window next to your buddy." },
  { id: "sidebar", name: "Sidebar", note: "Full height at the right edge. Your buddy hides while it is open." },
];

/** A wireframe of the screen with the chat open in this style. */
function ChatSkeleton({ style }: { style: ChatStyle }) {
  return (
    <span className={`chat-skel ${style}`} aria-hidden="true">
      <span className="skel-win" />
      <span className="skel-chat">
        <span className="skel-line w60" />
        <span className="skel-msg in" />
        <span className="skel-msg out" />
        <span className="skel-msg in short" />
        <span className="skel-input" />
      </span>
      {style === "popup" && <span className="skel-buddy" />}
    </span>
  );
}

const MOODS: { id: Mood; name: string }[] = [
  { id: "idle", name: "Idle" },
  { id: "listening", name: "Listening" },
  { id: "thinking", name: "Thinking" },
  { id: "alert", name: "Alert" },
  { id: "happy", name: "Happy" },
];

export function AvatarSettingsTab() {
  const saved = useAvatar();
  const [mood, setMood] = useState<Mood>("idle");
  const [error, setError] = useState<string | null>(null);
  if (!saved) return null;
  const c = saved;
  const b = buddy(c.kind);
  const finish = finishOf(c);

  const save = async (next: AvatarConfig) => {
    setError(null);
    try {
      await api.avatarSet(next);
    } catch (e) {
      setError(String(e));
    }
  };

  return (
    <section className="set-card" aria-labelledby="av-h">
      <div className="set-head">
        <h2 id="av-h">Your buddy</h2>
      </div>
      <p className="set-lead">Pick who floats on your screen. The menu bar icon shows the same buddy as an outline.</p>

      <div className="av-stage" data-testid="av-preview">
        {/* Remount on mood change so one-shot moves (hop, shake) play again. */}
        <Avatar key={mood} cfg={c} mood={mood} />
      </div>
      <div className="av-moods" role="group" aria-label="Try a mood">
        {MOODS.map((m) => (
          <button key={m.id} type="button" aria-pressed={mood === m.id} onClick={() => setMood(m.id)}>{m.name}</button>
        ))}
      </div>

      <span className="av-label" id="av-kind">Buddy</span>
      <div className="av-pick" role="radiogroup" aria-labelledby="av-kind">
        {BUDDIES.map((x) => {
          const cfg = x.id === c.kind ? c : switchKind(c, x.id);
          return (
            <button key={x.id} type="button" role="radio" className="av-tile" aria-checked={x.id === c.kind} onClick={() => void save(cfg)}>
              <span><Avatar cfg={cfg} still /></span>
              {x.name}
            </button>
          );
        })}
      </div>

      {b.fixed ? (
        <p className="av-note">The droid keeps its own colors.</p>
      ) : (
        <>
          <span className="av-label" id="av-color">Color</span>
          <div className="av-swatches" role="radiogroup" aria-labelledby="av-color">
            {PALETTE.map((p) => (
              <button key={p.hex} type="button" role="radio" aria-label={p.name} title={p.name} aria-checked={c.color === p.hex} style={{ background: p.hex }} onClick={() => void save({ ...c, color: p.hex })} />
            ))}
          </div>

          <span className="av-label" id="av-finish">Finish</span>
          <div className="av-finish" role="radiogroup" aria-labelledby="av-finish">
            {FINISHES.map((f) => (
              <button key={f.id} type="button" role="radio" aria-checked={finish === f.id} disabled={b.pixel} onClick={() => void save({ ...c, finish: f.id })}>{f.name}</button>
            ))}
          </div>
          {b.pixel && <p className="av-note">Boop is pixel art, so it is always flat.</p>}
        </>
      )}
      <span className="av-label" id="av-chat">Chat window</span>
      <div className="chat-styles" role="radiogroup" aria-labelledby="av-chat">
        {CHAT_STYLES.map((s) => (
          <button key={s.id} type="button" role="radio" className="chat-style" aria-checked={c.chat_style === s.id} onClick={() => void save({ ...c, chat_style: s.id })}>
            <ChatSkeleton style={s.id} />
            <span className="chat-style-name">{s.name}</span>
            <span className="chat-style-note">{s.note}</span>
          </button>
        ))}
      </div>

      <label className="toggle chat-fade">
        <input type="checkbox" role="switch" checked={c.fade_for_video} onChange={(e) => void save({ ...c, fade_for_video: e.target.checked })} />
        <span>Fade out during fullscreen video</span>
      </label>
      <p className="av-note">Your buddy hides while a video plays fullscreen on its screen, and comes back when you pause or exit fullscreen. Fullscreen apps without video are not affected.</p>
      {error && <p className="set-err" role="alert">{error}</p>}
    </section>
  );
}
