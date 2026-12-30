import {
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { location, measureAt } from "./barGrid.ts";
import { floorIndex, type Page } from "./barRows.ts";
import type { Playback } from "./barSettings.ts";

// Neither the beat nor the sweep has its own timer. A seek or a missed
// frame jumps straight to the position reported by the lyric clock.
function drawNeedle(needle: HTMLDivElement, page: Page, time?: number) {
  const row =
    time === undefined ? undefined : page.rows[measureAt(page.rows, time)];
  if (!row || time === undefined) {
    needle.hidden = true;
    return;
  }
  const { x } = location(row, time);
  needle.hidden = false;
  needle.style.height = row.height + "px";
  needle.style.transform = `translate3d(${x * page.width}px, ${row.top}px, 0)`;
}

export function useBarCursor(clock: Playback, page?: Page) {
  const needle = useRef<HTMLDivElement>(null);
  const [cursor, set] = useState<number>();
  const previous = useRef<number | undefined>(undefined);
  const sample = useEffectEvent(() => {
    const position = clock.read(performance.now());
    const time =
      position !== undefined &&
      position >= 0 &&
      (!clock.duration || position < clock.duration)
        ? position
        : undefined;
    if (needle.current && page) drawNeedle(needle.current, page, time);
    // React only needs to wake at a beat, onset or release.
    const next =
      time === undefined || !page
        ? undefined
        : page.events[floorIndex(page.events, time, (t) => t)];
    if (previous.current !== next) {
      previous.current = next;
      set(next);
    }
  });
  useLayoutEffect(() => {
    sample();
  }, [clock, page]);
  useEffect(() => {
    if (!clock.playing || !page) return;
    let frame: number;
    function tick() {
      if (!document.hidden) sample();
      frame = requestAnimationFrame(tick);
    }
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [clock.playing, page]);
  return { cursor, needle };
}
