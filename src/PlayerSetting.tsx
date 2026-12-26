import { invoke } from "@tauri-apps/api/core";
import { useEffect, useState } from "react";

export type Choice = { name: string; label: string };
const KEY = "liner.player";
/** The default: follow whichever player is playing. */
const ANY: Choice = { name: "", label: "" };
const SONE = "org.mpris.MediaPlayer2.io.github.lullabyX.sone";

export function loadPlayer(): Choice {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) || "null");
    if (!window.linerWindows && saved?.name === SONE)
      return { name: SONE, label: "SONE" };
    const valid = window.linerWindows
      ? /^windows:[0-9a-f]{64}$/
      : /^org\.mpris\.MediaPlayer2\.[\w.-]+$/;
    if (
      !saved?.label ||
      typeof saved.name !== "string" ||
      !valid.test(saved.name)
    )
      return ANY;
    return { name: saved.name, label: String(saved.label).slice(0, 64) };
  } catch {
    return ANY;
  }
}

/** Which player Liner follows. Left alone, Liner follows whatever is playing. */
export function PlayerSetting({
  choice,
  onChange,
}: {
  choice: Choice;
  onChange: (c: Choice) => void;
}) {
  const [others, setOthers] = useState<Choice[]>([]);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let stopped = false;
    let timer: number;
    async function refresh() {
      try {
        const list = await invoke<Choice[]>("players");
        if (stopped) return;
        setOthers(list ?? []);
        setFailed(false);
      } catch {
        if (!stopped) setFailed(true);
      }
      if (!stopped) timer = window.setTimeout(refresh, 2000);
    }
    void refresh();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, []);
  const chosen =
    choice.name &&
    choice.name !== SONE &&
    !others.some((p) => p.name === choice.name);
  return (
    <section>
      <strong id="player-label">Playback source</strong>
      <p id="player-help">
        Liner follows the last player to start or resume. Choose a player to
        stay with it. Some browsers share one player across tabs.
      </p>
      <select
        aria-labelledby="player-label"
        aria-describedby="player-help"
        value={choice.name}
        onChange={(e) =>
          onChange(
            e.target.value === ""
              ? ANY
              : e.target.value === SONE
                ? { name: SONE, label: "SONE" }
                : others.find((p) => p.name === e.target.value)!,
          )
        }
      >
        <option value="">Whatever is playing</option>
        {!window.linerWindows && <option value={SONE}>SONE</option>}
        {chosen && (
          <option value={choice.name}>{choice.label} (unavailable)</option>
        )}
        {others.map((p) => (
          <option key={p.name} value={p.name}>
            {p.label}
          </option>
        ))}
      </select>
      {failed && <p role="status">Can't list players. Trying again…</p>}
    </section>
  );
}

export function savePlayer(choice: Choice) {
  if (choice.name)
    localStorage.setItem(
      KEY,
      JSON.stringify({ name: choice.name, label: choice.label }),
    );
  else localStorage.removeItem(KEY);
}
