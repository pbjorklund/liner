import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import "./style.css";
import { MobileReader } from "./MobileReader.tsx";
import {
  cues,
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
import { BarCanvas } from "./BarCanvas.tsx";
import { defaults } from "./barSettings.ts";
import "./bars.css";
import "./sitePreview.css";

const mode = location.hash.slice(1);

declare const __SONG__: {
  title: string;
  artist: string;
  lrc: string;
  pronunciations: Record<string, string>;
  notes: Omit<Note, "url">[];
};
const song = __SONG__;
const start = parseLrc(song.lrc)[0].at!;
const source = `[offset:${start}]\n${song.lrc}`;
const { voices } = cues(source);
const sheet = reading(
  source,
  song.notes.map((note) => ({ ...note, url: "" })),
);
const [, pinned, live] = passages(sheet.aligned);
// Loop just the timed excerpt, leaving one phrase for the last line.
const duration = sheet.lines.at(-1)!.at! + 4000;
const initial = mode === "pin" ? sheet.lines[live.start].at! : 0;

// The demo has no player. Anchor it to monotonic time rather than advancing
// by a fixed interval: the grid can sample between ordinary lyric updates.
function demoClock(position: number, started?: number) {
  return {
    duration,
    offset: 0,
    playing: started !== undefined,
    read: (now: number) =>
      started === undefined
        ? position
        : (position + (now - started)) % duration,
  };
}
function Preview() {
  const [bars, showBars] = useState(mode === "bars");
  const pane = useRef<HTMLDivElement>(null);
  const [clock, setClock] = useState(() => demoClock(initial));
  const [elapsed, setElapsed] = useState(initial);
  const [playing, setPlaying] = useState(
    // Keep the split word in the first bar visible until the visitor starts the demo.
    mode !== "bars" && !matchMedia("(prefers-reduced-motion: reduce)").matches,
  );
  const [visible, setVisible] = useState(false);
  const [browsing, setBrowsing] = useState(false);
  useFollow(
    pane,
    ".row.live",
    currentLine(sheet.lines, elapsed),
    browsing || !!mode || bars,
    sheet,
  );

  useEffect(() => {
    let inView = false;
    function update() {
      setVisible(inView && !document.hidden);
    }
    const observer = new IntersectionObserver(([entry]) => {
      inView = entry.isIntersecting;
      update();
    });
    observer.observe(document.body);
    document.addEventListener("visibilitychange", update);
    return () => {
      observer.disconnect();
      document.removeEventListener("visibilitychange", update);
    };
  }, []);
  const running = mode !== "reader" && playing && visible;
  useLayoutEffect(() => {
    const now = performance.now();
    setClock((old) => demoClock(old.read(now), running ? now : undefined));
  }, [running]);
  useLayoutEffect(() => {
    if (bars) return;
    const update = () => setElapsed(clock.read(performance.now()));
    update();
    if (!clock.playing) return;
    const id = window.setInterval(update, 100);
    return () => clearInterval(id);
  }, [bars, clock]);

  async function jump(at: number) {
    setBrowsing(false);
    setClock(demoClock(at, running ? performance.now() : undefined));
    return true;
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
      <header className="demo-heading">
        <div>
          <h1>{song.title}</h1>
          {song.artist} · No audio
        </div>
        <button
          onClick={() => {
            setBrowsing(false);
            setPlaying(!playing);
          }}
        >
          {playing ? "Pause demo" : "Run demo"}
        </button>
      </header>
      {!mode && (
        <nav className="bar-layout" aria-label="Lyrics layout">
          <button
            type="button"
            aria-pressed={!bars}
            onClick={() => showBars(false)}
          >
            Lyrics
          </button>
          <button
            type="button"
            aria-pressed={bars}
            onClick={() => {
              setBrowsing(false);
              showBars(!bars);
            }}
          >
            Bars
          </button>
        </nav>
      )}
      {bars ? (
        <BarCanvas
          basis="demo"
          fit
          clock={clock}
          lines={voices}
          dictionary={song.pronunciations}
          settings={defaults}
        />
      ) : mode === "follow" || mode === "pin" ? (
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
