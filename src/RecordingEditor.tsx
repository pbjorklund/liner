import { useEffect, useRef, useState } from "react";
import type { AudioMap } from "./audioBeat.ts";
import { tempoSections, type Grid } from "./barGrid.ts";
import type { Settings } from "./barSettings.ts";
import { recordingMap } from "./recording.ts";

function time(ms: number) {
  const seconds = ((ms % 60000) / 1000).toFixed(3).padStart(6, "0");
  return `${Math.floor(ms / 60000)}:${seconds}`;
}

function Proposal({
  map,
  replace,
  accept,
}: {
  map: AudioMap;
  replace: boolean;
  accept: () => void;
}) {
  const { grid, hits, total } = map;
  const changes = tempoSections(grid);
  return (
    <>
      <p role="status">
        Audio estimate · {grid.meter}. {hits} of {total} beats fall within 45 ms
        of a detected hit. Check the first downbeat and the count against your
        player.
      </p>
      <table className="bar-changes" aria-label="Proposed beat map">
        <thead>
          <tr>
            <th>Bar</th>
            <th>Downbeat</th>
            <th>BPM</th>
          </tr>
        </thead>
        <tbody>
          {changes.map(({ bar, at, bpm }) => (
            <tr key={bar}>
              <td>{bar}</td>
              <td>{time(at)}</td>
              <td>{bpm}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p>
        {replace ? "This replaces your beat map, including its marks. " : ""}
        Word and rhyme edits stay. Choose Save bars to keep the new map.
      </p>
      <button type="button" className="primary" onClick={accept}>
        {replace ? "Replace beat map" : "Use this map"}
      </button>
    </>
  );
}

export function RecordingEditor({
  value,
  duration,
  onReview,
}: {
  value: Settings;
  duration: number;
  onReview: (grid?: Grid) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const current = useRef<AbortController | null>(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<AudioMap | string>();
  useEffect(() => () => current.current?.abort(), []);
  async function choose(file: File) {
    current.current?.abort();
    const request = new AbortController();
    current.current = request;
    setBusy(true);
    setResult(undefined);
    try {
      const next = await recordingMap(
        file,
        value.grid,
        duration,
        request.signal,
      );
      if (!request.signal.aborted) setResult(next);
    } catch {
      if (!request.signal.aborted)
        setResult("Can't open this file. Choose another recording.");
    } finally {
      if (current.current === request) current.current = null;
      if (!request.signal.aborted) setBusy(false);
    }
  }
  return (
    <>
      <p>
        Choose the same recording you're listening to. Liner checks the beat on
        this device using {value.grid.meter}. It never plays, saves or uploads
        the audio.
      </p>
      <input
        hidden
        ref={input}
        type="file"
        accept="audio/*"
        aria-label="Local recording"
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (file) void choose(file);
        }}
      />
      {busy ? (
        <p role="status">Finding beats…</p>
      ) : (
        <button type="button" onClick={() => input.current?.click()}>
          Choose audio file
        </button>
      )}
      {typeof result === "string" ? (
        <p role="alert">{result}</p>
      ) : (
        result && (
          <Proposal
            map={result}
            replace={!value.automatic}
            accept={() => onReview(result.grid)}
          />
        )
      )}
      <button type="button" onClick={() => onReview()}>
        {busy ? "Stop analysis" : "Keep current map"}
      </button>
    </>
  );
}
