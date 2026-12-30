import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type RefObject,
  type KeyboardEvent,
} from "react";
import type { CueLine } from "./timing.ts";
import { location, measureAt } from "./barGrid.ts";
import { useBarCursor } from "./useBarCursor.ts";
import { BarPatterns, lineStarts, spoken } from "./BarPatterns.tsx";
import { BarTempo, type TempoSource } from "./BarTempo.tsx";
import { release } from "./vocalTimeline.ts";
import { hitsFor, phrases, type Unit, type Hit } from "./barLyrics.ts";
import { rhymes, type Dictionary, type RhymeMap } from "./barRhymes.ts";
import { floorIndex, paginate, type Page, type Row } from "./barRows.ts";
import type { Settings, Playback } from "./barSettings.ts";
import { scrollHandlers } from "./useFollow.ts";

type Props = {
  fit: boolean;
  basis: TempoSource;
  clock: Playback;
  settings: Settings;
  lines: CueLine[];
  dictionary: Dictionary;
  initialLine?: number;
  resume?: () => void;
  browse?: (line: number) => void;
};
type Pane = RefObject<HTMLDivElement | null>;
// Android text zoom changes the rendered font and line height without
// resizing the pane or affecting canvas measurements. Observe both.
const sampleSize = 16;
function useSize(pane: Pane, fit: boolean) {
  const [size, set] = useState({ width: 0, height: 0, textScale: 1 });
  useLayoutEffect(() => {
    const el = pane.current!;
    const sample = el.querySelector(".bar-font");
    function measure() {
      const textScale = sample
        ? parseFloat(getComputedStyle(sample).fontSize) / sampleSize
        : 1;
      set({ width: el.clientWidth, height: el.clientHeight, textScale });
    }
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    if (sample) observer.observe(sample);
    return () => observer.disconnect();
  }, [pane, fit]);
  return size;
}
function build(
  settings: Settings,
  hits: Hit[],
  duration: number,
  through: number,
  viewport: number,
  fit: boolean,
  textScale: number,
) {
  // In the phone layout zoom changes the preferred text size, never
  // the width of the sheet. Use the pane after padding and scrollbars.
  const width = fit
    ? Math.max(1, viewport - 4)
    : Math.max(160, Math.round((viewport - 4) * settings.zoom));
  const base = Math.round(Math.min(22, Math.max(14, viewport / 36)));
  const font = base * textScale;
  const ctx = document.createElement("canvas").getContext("2d")!;
  ctx.font = "600 " + font + 'px "Noto Sans", system-ui, sans-serif';
  try {
    return {
      page: paginate(
        settings.grid,
        hits,
        duration,
        through,
        width,
        (s) => ctx.measureText(s).width,
        font,
        fit ? settings.zoom : undefined,
      ),
    };
  } catch (e) {
    return { error: (e as Error).message };
  }
}
function usePage(
  { clock, settings, lines, dictionary, fit }: Props,
  width: number,
  textScale: number,
) {
  const { duration, offset } = clock;
  const phrasesByLine = useMemo(
    () =>
      phrases(
        lines,
        settings.edits,
        settings.language === "English" ? dictionary : null,
      ),
    [lines, settings.edits, settings.language, dictionary],
  );
  const matches = useMemo(
    () => rhymes(phrasesByLine, dictionary, settings.filter, settings.near),
    [phrasesByLine, dictionary, settings.filter, settings.near],
  );
  const hits = useMemo(
    () =>
      hitsFor(
        lines,
        phrasesByLine,
        settings.detail,
        offset,
        duration,
        settings.grid,
      ),
    [lines, phrasesByLine, settings.detail, offset, duration, settings.grid],
  );
  const [through, extend] = useState(0);
  const starts = useMemo(
    () => lineStarts(hits, lines, offset),
    [hits, lines, offset],
  );
  const layout = useMemo(() => {
    const result = build(
      settings,
      hits,
      duration,
      through,
      width,
      fit,
      textScale,
    );
    // An instrumental break can start between beats without a vocal onset.
    const rests = starts.filter((s) => s.voice === undefined);
    if (result.page && rests.length) {
      result.page.events.push(...rests.map((s) => s.at));
      result.page.events.sort((a, b) => a - b);
    }
    return result;
  }, [settings, hits, duration, through, width, fit, textScale, starts]);
  useEffect(() => {
    if (duration || !layout.page) return;
    const now = clock.read(performance.now());
    if (now !== undefined && now >= layout.page.rows.at(-1)!.end) extend(now);
  }, [clock, duration, layout]);
  const estimated = useMemo(
    () => hits.some((h) => h.origin === "estimated"),
    [hits],
  );
  return { matches, starts, estimated, ...layout };
}
function visible(page: Page, top: number, height: number, focus?: string) {
  const start = Math.max(0, floorIndex(page.rows, top, (r) => r.top) - 3);
  const stop = floorIndex(page.rows, top + height, (r) => r.top) + 4;
  const rows = page.rows.slice(start, stop);
  const pinned = focus && page.places.get(focus);
  if (typeof pinned === "number" && (pinned < start || pinned >= stop))
    rows.push(page.rows[pinned]);
  return rows;
}
function active(hit: Hit, time?: number) {
  return time !== undefined && hit.at <= time && time < release(hit);
}
function tone(unit: Unit, map: RhymeMap, selected?: string) {
  const keys = map.families.get(unit.id) ?? [];
  const key = selected ?? keys[0];
  const match = !!key && keys.includes(key);
  const color = match ? map.colors.get(key) || (selected ? "sky" : "") : "";
  const pattern = key?.split(":", 1)[0];
  return {
    color,
    match,
    keys,
    pattern: match && key.includes(":") ? pattern : undefined,
  };
}
function reveal(el: HTMLElement, index: number, page: Page, time?: number) {
  const row = page.rows[index];
  if (!row) return;
  const ideal = Math.max(
    0,
    Math.min(row.top, row.top + row.height / 2 - el.clientHeight * 0.28),
  );
  const first = page.rows[floorIndex(page.rows, ideal, (r) => r.top)];
  const sustain = row.sustain;
  if (sustain && time !== undefined && time < sustain.until) {
    const onset = page.rows[sustain.from];
    if (row.top + row.height - onset.top <= el.clientHeight) {
      el.scrollTop = Math.min(first.top, onset.top);
      return;
    }
  }
  el.scrollTop = first.top;
}
function target(page: Page, line: number) {
  return page.rows.findIndex((row) => row.hits.some((h) => h.line === line));
}
// Follow within a bar too. At higher zoom a later beat may be fully
// offscreen even though its row is visible. Never scroll the outer reader.
function followWord(el: HTMLDivElement) {
  if (el.scrollWidth <= el.clientWidth) return;
  const active = el.querySelectorAll<HTMLElement>(".bar-hit[data-live]");
  const hit = active[active.length - 1];
  if (!hit) return;
  const box = hit.getBoundingClientRect();
  const left = box.left - el.getBoundingClientRect().left;
  if (left < 0 || left + box.width > el.clientWidth)
    el.scrollLeft += left + (box.width - el.clientWidth) / 2;
}
function useScroll(
  pane: Pane,
  page: Page | undefined,
  initialLine: number | undefined,
  now: number | undefined,
  width: number,
) {
  const [top, scroll] = useState(0),
    [held, hold] = useState(initialLine !== undefined);
  const old = useRef<Page | undefined>(undefined);
  const current = page && now !== undefined ? measureAt(page.rows, now) : -1;
  useLayoutEffect(() => {
    if (!page || !width) return;
    const previous = old.current;
    const el = pane.current!;
    if (!held) reveal(el, current, page, now);
    else if (previous && previous !== page) {
      const idx = floorIndex(previous.rows, top, (r) => r.top);
      // Rotation can shrink a whole bar below the old pixel offset.
      const before = previous.rows[idx],
        after = page.rows[idx];
      const fraction = (top - before.top) / before.height;
      if (after) el.scrollTop = after.top + fraction * after.height;
    } else if (!previous && initialLine !== undefined)
      reveal(el, target(page, initialLine), page);
    old.current = page;
    scroll(el.scrollTop);
  }, [page, current, width, held, initialLine]);
  useLayoutEffect(() => {
    if (!held && now !== undefined && page) followWord(pane.current!);
  }, [held, now, page, top, pane]);
  return { top, scroll, held, hold, current };
}
function navigation(
  page: Page,
  unit: string | undefined,
  selected: string | undefined,
  matches: RhymeMap,
  key: string,
) {
  const here = unit ? (page.places.get(unit) ?? 0) : 0;
  const direction = key === "ArrowLeft" || key === "ArrowUp" ? -1 : 1;
  if (key === "ArrowUp" || key === "ArrowDown") {
    for (let i = here + direction; page.rows[i]; i += direction) {
      const u = page.rows[i].hits[0]?.units[0];
      if (u) return u.id;
    }
    return;
  }
  const ids = [...page.places.keys()].filter(
    (id) => !selected || matches.families.get(id)?.includes(selected),
  );
  if (!unit) return ids[0];
  return ids[(ids.indexOf(unit) + direction + ids.length) % ids.length];
}
export function BarCanvas(props: Props) {
  const pane = useRef<HTMLDivElement>(null);
  const { width, height, textScale } = useSize(pane, props.fit);
  const { matches, starts, page, estimated, error } = usePage(
    props,
    width,
    textScale,
  );
  const { cursor: now, needle } = useBarCursor(props.clock, page);
  const { held, hold, top, scroll, current } = useScroll(
    pane,
    page,
    props.initialLine,
    now,
    width,
  );
  const currentRow = page?.rows[current];
  const pulse =
    currentRow && now !== undefined
      ? location(currentRow, now).beat
      : undefined;
  const [selected, select] = useState<string>(),
    [focus, focusOn] = useState<string>();
  useEffect(() => {
    select(undefined);
  }, [props.settings]);
  const pending = useRef<string | undefined>(undefined);
  useLayoutEffect(() => {
    if (!pending.current) return;
    const button = pane.current?.querySelector<HTMLButtonElement>(
      '[data-hit="' + pending.current + '"]',
    );
    if (button) {
      button.focus({ preventScroll: true });
      button.scrollIntoView({ block: "nearest", inline: "nearest" });
      pending.current = undefined;
    }
  });
  function browse(el: HTMLDivElement) {
    scroll(el.scrollTop);
    if (!page || !held || !props.browse) return;
    const row =
      page.rows[
        floorIndex(
          page.rows,
          el.scrollTop + el.clientHeight * 0.25,
          (r) => r.top,
        )
      ];
    if (row.hits.length) props.browse(row.hits[0].line);
  }
  function resume() {
    select(undefined);
    hold(false);
    props.resume?.();
  }
  function isolate(keys: string[]) {
    hold(true);
    const i = selected ? keys.indexOf(selected) : -1;
    select(keys[i + 1]);
  }
  function keydown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === "Escape") {
      resume();
      return;
    }
    if (["Home", "End", "PageDown", "PageUp", " "].includes(event.key))
      hold(true);
    if (!event.key.startsWith("Arrow") || !page) return;
    event.preventDefault();
    hold(true);
    const id = navigation(page, focus, selected, matches, event.key);
    if (!id) return;
    pending.current = id;
    focusOn(id);
    reveal(pane.current!, page.places.get(id)!, page);
  }
  return (
    <>
      <BarTempo
        page={page}
        current={currentRow}
        beat={pulse}
        top={top}
        basis={props.basis}
      />
      <BarPatterns
        page={page}
        top={top}
        starts={starts}
        now={held ? undefined : now}
        matches={matches}
        selected={selected}
      />
      <div
        className="bar-scroll"
        ref={pane}
        role="region"
        aria-label="Lyrics in bars"
        tabIndex={0}
        {...scrollHandlers(() => hold(true))}
        onKeyDown={keydown}
        onScroll={(e) => browse(e.currentTarget)}
      >
        {props.fit && (
          <span
            className="bar-font"
            aria-hidden="true"
            style={{ fontSize: sampleSize }}
          />
        )}
        {page && (
          <div
            className="bar-sheet"
            data-fit={props.fit || undefined}
            style={{
              width: page.width,
              height: page.height + height * 0.65,
              fontSize: page.font / textScale,
            }}
          >
            {visible(page, top, height, focus).map((row) => (
              <div
                key={row.number}
                className="measure"
                data-bar={row.number}
                data-empty={(!row.hits.length && !row.sustain) || undefined}
                data-sustain={row.sustain ? true : undefined}
                aria-current={page.rows[current] === row ? "true" : undefined}
                style={{
                  top: row.top,
                  height: row.height,
                  gridTemplateColumns: `repeat(${row.beats.length - 1}, minmax(0, 1fr))`,
                }}
              >
                {row.shading.map(({ left, right }, index) => (
                  <div
                    className="bar-hold"
                    aria-hidden="true"
                    key={index}
                    style={{
                      left: left * 100 + "%",
                      width: (right - left) * 100 + "%",
                    }}
                  />
                ))}
                {row.cells.map((cell, index) => (
                  <div
                    className="bar-cell"
                    key={index}
                    data-pulse={
                      row === currentRow && index + 1 === pulse
                        ? pulse
                        : undefined
                    }
                  >
                    {cell.hits.map((hit) => (
                      <div
                        className="bar-hit"
                        key={hit.units[0].id}
                        data-line={hit.line}
                        data-beat={hit.beat}
                        data-timing={hit.origin}
                        data-continues={hit.continues}
                        data-live={active(hit, now) || undefined}
                        style={{
                          left: page.inset + hit.x,
                          top: props.fit
                            ? "50%"
                            : Math.round(page.font * 0.3) +
                              hit.lane * page.leading,
                          width: props.fit ? undefined : hit.width,
                          transform: props.fit
                            ? `translateY(-50%) scale(${cell.scale}, ${row.scale})`
                            : undefined,
                          lineHeight: page.leading / page.font,
                        }}
                      >
                        {hit.units.map((unit) => {
                          const { color, match, keys, pattern } = tone(
                            unit,
                            matches,
                            selected,
                          );
                          return (
                            <button
                              key={unit.id}
                              dir="auto"
                              className="bar-word"
                              data-hit={unit.id}
                              data-tone={color}
                              data-pattern={pattern}
                              data-muted={(!!selected && !match) || undefined}
                              aria-label={spoken(unit, row, hit, keys, matches)}
                              aria-pressed={selected ? match : undefined}
                              onFocus={() => focusOn(unit.id)}
                              onClick={() => isolate(keys)}
                            >
                              {unit.text}
                            </button>
                          );
                        })}
                      </div>
                    ))}
                  </div>
                ))}
              </div>
            ))}
            <div className="bar-track" aria-hidden="true">
              <div className="bar-needle" ref={needle} />
            </div>
          </div>
        )}
      </div>
      {estimated && !error && (
        <small className="bar-estimate">
          Some syllable starts are estimated.
          {props.basis !== "demo" && " Correct them in Edit bars."}
        </small>
      )}
      {error && <p role="alert">{error}</p>}
      {held && now !== undefined && (
        <footer className="reading-status">
          <button onClick={resume}>Resume live</button>
        </footer>
      )}
    </>
  );
}
