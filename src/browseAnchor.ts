import { useLayoutEffect, useRef, type RefObject } from "react";
import type { Reading } from "./timing.ts";

export type Place = { line: number; note?: string; fraction: number };
function readingPoint(pane: HTMLElement) {
  const top =
    pane === document.scrollingElement ? 0 : pane.getBoundingClientRect().top;
  return top + pane.clientHeight / 4;
}

// A line number alone loses the reader's place midway through a long note.
export function anchor(pane: HTMLElement): Place | undefined {
  const point = readingPoint(pane);
  const nodes = pane.querySelectorAll<HTMLElement>(
    ".row[data-line], [data-credit]",
  );
  for (const node of nodes) {
    const rect = node.getBoundingClientRect();
    if (rect.bottom < point) continue;
    if (pane === document.scrollingElement && rect.top > point) return;
    return {
      line: Number(node.dataset.line ?? node.dataset.start),
      note: node.dataset.credit,
      fraction: Math.max(0, (point - rect.top) / Math.max(1, rect.height)),
    };
  }
}

export function restore(
  pane: HTMLElement | null,
  selector: string,
  fraction: number,
) {
  const node = pane?.querySelector<HTMLElement>(selector);
  if (!pane || !node) return;
  const rect = node.getBoundingClientRect();
  pane.scrollTop += rect.top + rect.height * fraction - readingPoint(pane);
}

// Capture the visible credit before any background update changes row heights.
export function useBrowseAnchor(
  pane: RefObject<HTMLElement | null>,
  held: boolean,
  reading: Reading,
) {
  const saved = useRef<Place | undefined>(undefined);
  useLayoutEffect(() => {
    const el = pane.current;
    if (!held || !el) {
      saved.current = undefined;
      return;
    }
    const previous = saved.current;
    if (previous?.note) {
      const selector = '[data-credit="' + previous.note + '"]';
      const exact = selector + '[data-start="' + previous.line + '"]';
      restore(
        el,
        el.querySelector(exact) ? exact : selector,
        previous.fraction,
      );
    } else if (previous)
      restore(el, '.row[data-line="' + previous.line + '"]', previous.fraction);
    function record() {
      if (el) saved.current = el.scrollTop > 0 ? anchor(el) : undefined;
    }
    record();
    const target = el === document.scrollingElement ? document : el;
    target.addEventListener("scroll", record, { passive: true });
    return () => target.removeEventListener("scroll", record);
  }, [held, reading, pane]);
}
