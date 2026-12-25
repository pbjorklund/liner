import {
  createContext,
  useContext,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import { useCompact } from "./MobileReader.tsx";
import { scrollHandlers, useFollow } from "./useFollow.ts";
import type { Reading } from "./timing.ts";

const preference = "liner.live.layout";
type Layout = "inline" | "columns";
const LayoutContext = createContext<{
  layout: Layout;
  change: (next: Layout) => void;
  remember: RefObject<(() => void) | null>;
} | null>(null);

export function LiveLayout({ children }: { children: ReactNode }) {
  const [layout, setLayout] = useState<Layout>(() => {
    try {
      return localStorage.getItem(preference) === "inline"
        ? "inline"
        : "columns";
    } catch {
      return "columns";
    }
  });
  const remember = useRef<(() => void) | null>(null);
  function change(next: Layout) {
    if (layout === next) return;
    remember.current?.();
    setLayout(next);
    try {
      localStorage.setItem(preference, next);
    } catch {
      /* The in-memory choice still works with storage disabled. */
    }
  }
  return (
    <LayoutContext.Provider value={{ layout, change, remember }}>
      {children}
    </LayoutContext.Provider>
  );
}

export function LayoutChoice() {
  const { layout, change } = useContext(LayoutContext)!;
  if (useCompact()) return null;
  return (
    <nav className="tabs" aria-label="Live layout">
      <button
        aria-pressed={layout === "inline"}
        onClick={() => change("inline")}
      >
        Inline
      </button>
      <button
        aria-pressed={layout === "columns"}
        onClick={() => change("columns")}
      >
        Two columns
      </button>
    </nav>
  );
}

type Place = { line: number; note?: string; fraction: number };
function readingPoint(pane: HTMLElement) {
  return pane.getBoundingClientRect().top + pane.clientHeight / 4;
}

// A line number alone loses the reader's place midway through a long note.
function anchor(pane: HTMLElement): Place | undefined {
  const point = readingPoint(pane);
  const nodes = pane.querySelectorAll<HTMLElement>(
    ".row[data-line], [data-credit]",
  );
  for (const node of nodes) {
    const rect = node.getBoundingClientRect();
    if (rect.bottom < point) continue;
    return {
      line: Number(node.dataset.line ?? node.dataset.start),
      note: node.dataset.credit,
      fraction: Math.max(0, (point - rect.top) / Math.max(1, rect.height)),
    };
  }
}

function restore(pane: HTMLElement | null, selector: string, fraction: number) {
  const node = pane?.querySelector<HTMLElement>(selector);
  if (!pane || !node) return;
  const rect = node.getBoundingClientRect();
  pane.scrollTop += rect.top + rect.height * fraction - readingPoint(pane);
}

function restorePlace(
  place: Place,
  doc: HTMLElement | null,
  lines: HTMLElement | null,
  notes: HTMLElement | null,
  reading: Reading,
) {
  const row = '.row[data-line="' + place.line + '"]';
  const id = place.note ?? reading.aligned[place.line]?.[0]?.id;
  const credit = '[data-credit="' + id + '"]';
  if (doc) {
    restore(
      doc,
      place.note ? credit + '[data-start="' + place.line + '"]' : row,
      place.fraction,
    );
    return;
  }
  restore(lines, row, place.note ? 0.5 : place.fraction);
  if (id !== undefined) restore(notes, credit, place.note ? place.fraction : 0);
}

// Capture the visible credit before any background update changes row heights.
function useBrowseAnchor(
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
      if (el) saved.current = anchor(el);
    }
    record();
    el.addEventListener("scroll", record, { passive: true });
    return () => el.removeEventListener("scroll", record);
  }, [held, reading, pane]);
}

type Pane = "lyrics" | "notes" | "document";
export function useLivePanes(
  reading: Reading,
  active: number,
  pinned: boolean,
  allNotes: boolean,
) {
  const { layout, remember } = useContext(LayoutContext)!;
  const inline = layout === "inline" && !allNotes && reading.lines.length > 0;
  const split = !inline && !allNotes && reading.ordered.length > 0;
  const container = useRef<HTMLElement>(null);
  const rail = useRef<HTMLDivElement>(null);
  const doc = useRef<HTMLDivElement>(null);
  const [held, setHeld] = useState({ lyrics: false, notes: false });
  const last = useRef<Pane>("lyrics");
  const pending = useRef<Place | undefined>(undefined);
  const browsing = held.lyrics || held.notes;
  useBrowseAnchor(rail, held.notes && split, reading);
  useBrowseAnchor(doc, browsing && inline, reading);
  function hold(pane: Pane) {
    last.current = pane;
    setHeld((old) => ({
      lyrics: old.lyrics || pane !== "notes",
      notes: old.notes || pane !== "lyrics",
    }));
  }
  useLayoutEffect(() => {
    remember.current = () => {
      if (!browsing) return;
      const pane = inline
        ? doc.current
        : last.current === "notes"
          ? rail.current
          : container.current;
      pending.current = pane ? anchor(pane) : undefined;
      if (pending.current) {
        last.current = pending.current.note ? "notes" : "lyrics";
        setHeld({ lyrics: true, notes: true });
      }
    };
    return () => {
      remember.current = null;
    };
  }, [browsing, inline, remember]);
  useFollow(
    container,
    pinned ? ".passage-mark.pinned" : ".active",
    active,
    held.lyrics || allNotes || inline,
    reading.aligned,
  );
  useFollow(
    rail,
    pinned ? ".note.pinned header" : ".note[aria-current] header",
    active,
    held.notes || !split,
    reading.aligned,
    container,
  );
  useFollow(
    doc,
    '.row[data-line="' + active + '"]',
    active,
    browsing || !inline,
    reading.aligned,
  );
  useLayoutEffect(() => {
    if (!pending.current) return;
    restorePlace(
      pending.current,
      doc.current,
      container.current,
      rail.current,
      reading,
    );
    pending.current = undefined;
  }, [inline, reading]);
  return {
    container,
    rail,
    doc,
    inline,
    split,
    browsing,
    linesEvents: scrollHandlers(() => hold("lyrics")),
    notesEvents: scrollHandlers(() => {
      if (split) hold("notes");
    }),
    documentEvents: scrollHandlers(() => hold("document")),
    resume: () => setHeld({ lyrics: false, notes: false }),
    reveal: () => setHeld((old) => ({ ...old, lyrics: false })),
  };
}
