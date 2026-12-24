import {
  useLayoutEffect,
  type RefObject,
  type PointerEvent,
  type KeyboardEvent,
} from "react";
// Centre the heading, not the whole annotation: the start of even a long note stays visible.
export function useFollow(
  pane: RefObject<HTMLElement | null>,
  selector: string,
  anchor: number | undefined,
  paused: boolean,
  layout: unknown,
) {
  useLayoutEffect(() => {
    const box = pane.current;
    if (!box || paused) return;
    const content = box.firstElementChild;
    if (!content) return;
    const target = box.querySelector<HTMLElement>(selector);
    const center = () => {
      box.style.setProperty("--breathing-room", box.clientHeight / 2 + "px");
      if (target) {
        const rect = target.getBoundingClientRect();
        box.scrollTop +=
          rect.top +
          rect.height / 2 -
          box.getBoundingClientRect().top -
          box.clientHeight / 2;
      } else if (anchor === -1) box.scrollTop = 0;
    };
    center();
    const observer = new ResizeObserver(center);
    observer.observe(box);
    observer.observe(content);
    return () => observer.disconnect();
  }, [pane, selector, anchor, paused, layout]);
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
