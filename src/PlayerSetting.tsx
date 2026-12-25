import { invoke } from "@tauri-apps/api/core";
import { useEffect, useState } from "react";

type Choice = { name: string; label: string };
const KEY = "liner.player";
/** The default: follow whichever player is playing. */
const ANY: Choice = { name: "", label: "" };
const SONE = "org.mpris.MediaPlayer2.io.github.lullabyX.sone";

export function loadPlayer(): Choice {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) || "null");
    return saved?.name === SONE
      ? { name: SONE, label: "SONE" }
      : saved?.label && /^org\.mpris\.MediaPlayer2\.[\w.-]+$/.test(saved.name)
        ? { name: saved.name, label: String(saved.label).slice(0, 64) }
        : ANY;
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
  useEffect(() => {
    let stopped = false;
    invoke<Choice[]>("players")
      .then((list) => {
        if (!stopped)
          setOthers(list.map((p) => ({ name: p.name, label: p.label })));
      })
      .catch(() => {});
    return () => {
      stopped = true;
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
        Liner follows whichever player is playing. Choose one only to ignore the
        others.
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
        <option value={SONE}>SONE</option>
        {chosen && <option value={choice.name}>{choice.label}</option>}
        {others.map((p) => (
          <option key={p.name} value={p.name}>
            {p.label}
          </option>
        ))}
      </select>
    </section>
  );
}

export function savePlayer(choice: Choice) {
  localStorage.setItem(KEY, JSON.stringify(choice));
}
