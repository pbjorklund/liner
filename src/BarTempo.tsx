import type { Estimate } from "./barEstimate.ts";
import { beatBpm } from "./barGrid.ts";
import { floorIndex, type Page, type Row } from "./barRows.ts";

export type TempoSource = Estimate["basis"] | "manual" | "audio" | "demo";
const labels = {
  lyrics: "Estimated",
  sections: "Estimated changes",
  fallback: "Default",
  metadata: "From file or player",
  manual: "Custom",
  audio: "Audio estimate",
  demo: "Demo",
};

export function BarTempo({
  page,
  current,
  beat,
  top,
  basis,
}: {
  page?: Page;
  current?: Row;
  beat?: number;
  top: number;
  basis: TempoSource;
}) {
  if (!page) return null;
  // Without a player position, show the first beat of the top visible bar.
  const row = current ?? page.rows[floorIndex(page.rows, top, (r) => r.top)];
  const meter = row.cells.length === 2 ? "6/8" : row.cells.length + "/4";
  return (
    <div className="bar-tempo">
      <strong>{beatBpm(row, beat ?? 1)} BPM</strong>
      <span>{meter}</span>
      <span>{labels[basis]}</span>
    </div>
  );
}
