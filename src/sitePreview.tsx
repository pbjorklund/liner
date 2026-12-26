import { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { Pause, Play } from "lucide-react";
import "./style.css";
import { MobileReader } from "./MobileReader.tsx";
import { currentLine, reading, type Note } from "./timing.ts";
import { scrollHandlers, useFollow } from "./useFollow.ts";
import "./sitePreview.css";

declare const __SONG__: {
  title: string;
  artist: string;
  lrc: string;
  notes: Omit<Note, "url">[];
};
const song = __SONG__;
const sheet = reading(
  song.lrc,
  song.notes.map((note) => ({ ...note, url: "" })),
);
const start = sheet.lines[0].at!;
// Loop just the timed excerpt, leaving one phrase for the last line.
const duration = sheet.lines.at(-1)!.at! - start + 4000;
function time(ms: number) {
  return (
    Math.floor(ms / 60000) +
    ":" +
    String(Math.floor(ms / 1000) % 60).padStart(2, "0")
  );
}

function Preview() {
  const pane = useRef<HTMLDivElement>(null);
  const [elapsed, setElapsed] = useState(0);
  const [playing, setPlaying] = useState(
    !matchMedia("(prefers-reduced-motion: reduce)").matches,
  );
  const [visible, setVisible] = useState(false);
  const [browsing, setBrowsing] = useState(false);
  const position = start + elapsed;
  useFollow(
    pane,
    ".row.live",
    currentLine(sheet.lines, position),
    browsing,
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
    if (!playing || !visible) return;
    let last = performance.now();
    const id = window.setInterval(() => {
      const now = performance.now();
      const delta = now - last;
      last = now;
      if (!document.hidden) setElapsed((value) => (value + delta) % duration);
    }, 100);
    return () => clearInterval(id);
  }, [playing, visible]);

  function seek(ms: number) {
    setBrowsing(false);
    setElapsed(ms);
  }
  return (
    <main className="phone preview">
      <header>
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
        <MobileReader
          reading={sheet}
          position={position}
          seek={async (at) => {
            seek(at - start);
            return true;
          }}
        />
      </div>
    </main>
  );
}
createRoot(document.getElementById("preview")!).render(<Preview />);
