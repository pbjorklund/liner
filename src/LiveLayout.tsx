import {
  createContext,
  useContext,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import {
  anchor,
  restore,
  useBrowseAnchor,
  type Place,
} from "./browseAnchor.ts";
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

export function LiveLayout({
  children,
  persist = true,
}: {
  children: ReactNode;
  persist?: boolean;
}) {
  const [layout, setLayout] = useState<Layout>(() => {
    try {
      return persist && localStorage.getItem(preference) === "inline"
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
    if (!persist) return;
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
  function readingPane() {
    if (inline) return doc.current;
    return last.current === "notes" ? rail.current : container.current;
  }
  useLayoutEffect(() => {
    remember.current = () => {
      if (!browsing) return;
      const pane = readingPane();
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
