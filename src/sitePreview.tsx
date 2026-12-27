import { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { Pause, Play } from "lucide-react";
import "./style.css";
import { MobileReader } from "./MobileReader.tsx";
import {
  currentLine,
  passages,
  parseLrc,
  reading,
  type Note,
} from "./timing.ts";
import { scrollHandlers, useFollow } from "./useFollow.ts";
import { DesktopReader } from "./Reader.tsx";
import { LiveLayout } from "./LiveLayout.tsx";
import { TvReading } from "./TvMode.tsx";
import "./sitePreview.css";

const mode = location.hash.slice(1);

declare const __SONG__: {
  title: string;
  artist: string;
  lrc: string;
  notes: Omit<Note, "url">[];
};
const song = __SONG__;
const start = parseLrc(song.lrc)[0].at!;
const sheet = reading(
  `[offset:${start}]\n${song.lrc}`,
  song.notes.map((note) => ({ ...note, url: "" })),
);
const [, pinned, live] = passages(sheet.aligned);
// Loop just the timed excerpt, leaving one phrase for the last line.
const duration = sheet.lines.at(-1)!.at! + 4000;
function time(ms: number) {
  return (
    Math.floor(ms / 60000) +
    ":" +
    String(Math.floor(ms / 1000) % 60).padStart(2, "0")
  );
}

function Preview() {
  const pane = useRef<HTMLDivElement>(null);
  const [elapsed, setElapsed] = useState(
    mode === "pin" ? sheet.lines[live.start].at! : 0,
  );
  const [playing, setPlaying] = useState(
    !matchMedia("(prefers-reduced-motion: reduce)").matches,
  );
  const [visible, setVisible] = useState(false);
  const [browsing, setBrowsing] = useState(false);
  useFollow(
    pane,
    ".row.live",
    currentLine(sheet.lines, elapsed),
    browsing || !!mode,
    sheet,
  );

  useEffect(() => {
    const observer = new IntersectionObserver(([entry]) =>
      setVisible(entry.isIntersecting),
    );
    observer.observe(document.body);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    if (mode === "reader" || !playing || !visible) return;
    let last = performance.now();
    const id = window.setInterval(() => {
      const now = performance.now();
      const delta = now - last;
      last = now;
      if (!document.hidden) setElapsed((value) => (value + delta) % duration);
    }, 100);
    return () => clearInterval(id);
  }, [playing, visible]);

  async function jump(at: number) {
    seek(at);
    return true;
  }
  function seek(ms: number) {
    setBrowsing(false);
    setElapsed(ms);
  }
  if (mode === "reader")
    return (
      <main className="preview standalone">
        <div
          className="excerpt"
          role="region"
          aria-label="Lyrics and notes"
          tabIndex={0}
        >
          <h1>{song.title}</h1>
          <p>{song.artist}</p>
          <MobileReader reading={sheet} />
        </div>
      </main>
    );
  return (
    <main className={!mode ? "phone preview" : "preview"}>
      <header className="transport">
        <button
          aria-label={playing ? "Pause" : "Play"}
          onClick={() => {
            setBrowsing(false);
            setPlaying(!playing);
          }}
        >
          {playing ? <Pause /> : <Play />}
        </button>
        <div>
          <h1>{song.title}</h1>
          {song.artist}
        </div>
        <span>
          {time(elapsed)} / {time(duration)}
        </span>
        <input
          aria-label="Preview position"
          type="range"
          min={0}
          max={duration - 1}
          step="any"
          value={elapsed}
          aria-valuetext={time(elapsed)}
          onChange={(event) => seek(event.currentTarget.valueAsNumber)}
        />
      </header>
      {mode === "follow" || mode === "pin" ? (
        <LiveLayout persist={false}>
          <DesktopReader
            initialPin={mode === "pin" ? pinned : undefined}
            reading={sheet}
            position={elapsed}
            offset={0}
            allNotes={false}
            seek={jump}
          />
        </LiveLayout>
      ) : mode === "tv" ? (
        <div className="tv-stage">
          <TvReading model={sheet} position={elapsed} offset={0} message="" />
        </div>
      ) : (
        <div
          className="excerpt"
          ref={pane}
          tabIndex={0}
          role="region"
          aria-label="Song excerpt"
          {...scrollHandlers(() => {
            setBrowsing(true);
            setPlaying(false);
          })}
        >
          <MobileReader reading={sheet} position={elapsed} seek={jump} />
        </div>
      )}
    </main>
  );
}
createRoot(document.getElementById("preview")!).render(<Preview />);
