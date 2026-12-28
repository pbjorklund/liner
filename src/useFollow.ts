import {
  useLayoutEffect,
  useRef,
  type RefObject,
  type PointerEvent,
  type KeyboardEvent,
} from "react";
// Retarget from the current scroll position instead of queuing line changes.
function glide(box: HTMLElement, end: number) {
  const start = box.scrollTop;
  const distance = end - start;
  if (Math.abs(distance) > box.clientHeight * 0.8) {
    box.scrollTop = end;
    const fade = box.animate([{ opacity: 0.55 }, { opacity: 1 }], {
      duration: 180,
      easing: "ease-out",
    });
    return () => fade.cancel();
  }
  const duration = box.classList.contains("tv-lyrics") ? 340 : 270;
  const began = performance.now();
  let frame: number;
  function tick(now: number) {
    const t = Math.max(0, Math.min(1, (now - began) / duration));
    box.scrollTop = start + distance * (1 - (1 - t) ** 3);
    if (t < 1) frame = requestAnimationFrame(tick);
  }
  frame = requestAnimationFrame(tick);
  return () => cancelAnimationFrame(frame);
}

// Use content coordinates so a running glide can't move the destination.
function midpoint(box: HTMLElement, target: HTMLElement) {
  const rect = target.getBoundingClientRect();
  const top =
    box === document.scrollingElement ? 0 : box.getBoundingClientRect().top;
  return box.scrollTop + rect.top + rect.height / 2 - top;
}
function followHeight(
  box: HTMLElement,
  target: HTMLElement | null,
  lyrics?: HTMLElement | null,
) {
  const readingLine = box.clientHeight * 0.25;
  if (box === document.scrollingElement && target) {
    // Large text and wrapped lines can reach behind the sticky layout buttons.
    const tools = box.querySelector<HTMLElement>(".android-reader .bar-layout");
    if (tools)
      return Math.max(
        readingLine,
        tools.offsetHeight + target.offsetHeight / 2,
      );
  }
  const row =
    lyrics?.querySelector<HTMLElement>(".passage-mark.pinned") ??
    lyrics?.querySelector<HTMLElement>(".row.active");
  return lyrics && row
    ? Math.min(readingLine, midpoint(lyrics, row))
    : readingLine;
}
// Let the first lines move down naturally before following at the quarter mark.
export function useFollow(
  pane: RefObject<HTMLElement | null>,
  selector: string,
  anchor: number | undefined,
  paused: boolean,
  layout: unknown,
  lyrics?: RefObject<HTMLElement | null>,
) {
  const lastPane = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    const box = pane.current;
    if (!box || paused) return;
    const content =
      box === document.scrollingElement ? document.body : box.firstElementChild;
    if (!content) return;
    const target = box.querySelector<HTMLElement>(selector);
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    let stop: (() => void) | undefined;
    let destination: number | undefined;
    function follow(animate: boolean) {
      if (!box) return;
      const goal = followHeight(box, target, lyrics?.current);
      box.style.setProperty(
        "--breathing-room",
        Math.max(0, box.clientHeight - goal) + "px",
      );
      if (!target) {
        if (anchor === -1) box.scrollTop = 0;
        return;
      }
      const end = Math.max(0, midpoint(box, target) - goal);
      // ResizeObserver also fires once on subscription. Don't snap a glide to its end.
      if (destination !== undefined && Math.abs(destination - end) < 1) return;
      destination = end;
      stop?.();
      if (animate && !motion.matches && Math.abs(box.scrollTop - end) > 1)
        stop = glide(box, end);
      else box.scrollTop = end;
    }
    follow(lastPane.current === box);
    lastPane.current = box;
    const observer = new ResizeObserver(() => follow(false));
    observer.observe(box);
    observer.observe(content);
    const verse = lyrics?.current?.firstElementChild;
    if (verse) observer.observe(verse);
    return () => {
      stop?.();
      observer.disconnect();
    };
  }, [pane, selector, anchor, paused, layout, lyrics]);
}
export function scrollHandlers(hold: () => void) {
  return {
    onWheel: hold,
    onTouchMove: hold,
    onPointerDown: (e: PointerEvent<HTMLElement>) => {
      if (
        e.clientX >=
        e.currentTarget.getBoundingClientRect().left +
          e.currentTarget.clientWidth
      )
        hold();
    },
    onKeyDown: (e: KeyboardEvent<HTMLElement>) => {
      if (
        [
          "ArrowDown",
          "ArrowUp",
          "PageDown",
          "PageUp",
          "Home",
          "End",
          " ",
        ].includes(e.key)
      )
        hold();
    },
  };
}
