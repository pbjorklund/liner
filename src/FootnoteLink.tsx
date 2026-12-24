import { useLayoutEffect, useRef } from "react";

// Hide the connector when either end is outside its scroll pane.
export function FootnoteLink({
  line,
  noteId,
  pinned,
}: {
  line: number;
  noteId: number;
  pinned: boolean;
}) {
  const path = useRef<SVGPathElement>(null);
  useLayoutEffect(() => {
    const curve = path.current!;
    const svg = curve.ownerSVGElement!;
    const root = svg.parentElement!;
    const lines = root.querySelector(".lines");
    const mark = root.querySelector(
      `.passage-mark.linked[data-note="${noteId}"] .mark`,
    );
    const target = root.querySelector(
      pinned ? ".note.pinned > header" : ".note[aria-current] > header",
    );
    const rail = root.querySelector(".insights");
    if (!lines || !mark || !target || !rail) return;
    function paint() {
      const frame = svg.getBoundingClientRect();
      const from = mark!.getBoundingClientRect();
      const to = target!.getBoundingClientRect();
      const box = lines!.getBoundingClientRect();
      const y = from.top + from.height / 2;
      const right = rail!.getBoundingClientRect();
      if (
        to.left <= box.right ||
        y < box.top + 4 ||
        y > box.bottom - 4 ||
        to.top < right.top ||
        to.bottom > right.bottom
      ) {
        curve.removeAttribute("d");
        return;
      }
      const gutter = box.right - frame.left;
      const end = to.left - frame.left - 6;
      const mid = (gutter + end) / 2;
      const startY = y - frame.top;
      const endY = to.top + to.height / 2 - frame.top;
      curve.setAttribute(
        "d",
        `M ${gutter} ${startY} C ${mid} ${startY} ${mid} ${endY} ${end} ${endY}`,
      );
    }
    const observer = new ResizeObserver(paint);
    for (const el of [
      root,
      lines,
      target,
      mark.parentElement,
      rail,
      root.querySelector(".notes"),
      root.querySelector(".verse"),
    ])
      if (el) observer.observe(el);
    lines.addEventListener("scroll", paint, { passive: true });
    rail.addEventListener("scroll", paint, { passive: true });
    paint();
    return () => {
      observer.disconnect();
      lines.removeEventListener("scroll", paint);
      rail.removeEventListener("scroll", paint);
      curve.removeAttribute("d");
    };
  }, [line, pinned, noteId]);
  return (
    <svg className="footnote-link" data-pinned={pinned} aria-hidden="true">
      <path ref={path} />
    </svg>
  );
}
