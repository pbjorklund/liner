import { useEffect, useRef, type ReactNode } from "react";
import { LayoutChoice } from "./LiveLayout.tsx";
export function TrackOptions({ children }: { children: ReactNode }) {
  const options = useRef<HTMLDetailsElement>(null);
  const collapse = () => options.current?.removeAttribute("open");
  useEffect(() => {
    function outside(e: Event) {
      if (!options.current?.contains(e.target as Node)) collapse();
    }
    document.addEventListener("pointerdown", outside);
    document.addEventListener("focusin", outside);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("focusin", outside);
    };
  }, []);
  return (
    <details
      className="options"
      ref={options}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          collapse();
          options.current?.querySelector("summary")?.focus();
        }
      }}
    >
      <summary>Track options</summary>
      <div
        className="dropdown"
        onClick={(e) => {
          if (
            (e.target as Element).closest(
              ".tabs button,aside button,[data-close]",
            )
          )
            collapse();
        }}
      >
        {children}
      </div>
    </details>
  );
}
export function ReadingControls({
  timed,
  source,
  manual,
  notesCount,
  mode,
  setMode,
  filename,
  origin,
  offset,
  adjust,
}: {
  timed: boolean;
  source?: string;
  manual: string;
  notesCount: number;
  mode: "live" | "all";
  setMode: (mode: "live" | "all") => void;
  filename?: string;
  origin?: string;
  offset: number;
  adjust: (v: number) => void;
}) {
  return (
    <div className="toolbar utility">
      {source && notesCount > 0 && (
        <nav className="tabs">
          <button
            aria-pressed={mode === "live"}
            onClick={() => setMode("live")}
          >
            {timed ? "Live lines" : "Lyrics"}
          </button>
          <button aria-pressed={mode === "all"} onClick={() => setMode("all")}>
            All notes · {notesCount}
          </button>
        </nav>
      )}
      {source && mode === "live" && <LayoutChoice />}
      {source && !timed && <span>Untimed lyrics · LRCLIB</span>}
      {timed && (
        <div className="bar sync">
          <span
            title={manual ? "Manual file" : (filename ?? origin ?? undefined)}
          >
            {manual ? "LRC" : origin}
            {offset ? ` ${offset > 0 ? "+" : ""}${offset} ms` : ""}
          </span>
          <div className="segmented">
            <button onClick={() => adjust(offset - 100)}>Earlier</button>
            <button onClick={() => adjust(0)}>Reset</button>
            <button onClick={() => adjust(offset + 100)}>Later</button>
          </div>
        </div>
      )}
    </div>
  );
}
