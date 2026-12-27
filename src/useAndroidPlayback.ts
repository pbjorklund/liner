import { useEffect, useState } from "react";
import type { Track } from "./timing.ts";

export type Call = <T>(action: string, value?: string | number) => Promise<T>;
type Session = Track & { app: string; speed?: number; positionKnown?: boolean };
export type Playing = Session & {
  key: string;
  sampled: number;
  started: boolean;
};
export type Playback = {
  access?: boolean;
  track?: Playing;
  message?: string;
  ready: boolean;
};

export function sample(current: Session, previous?: Playing): Playing {
  const { player, app, id, artist = "", title, album = "" } = current;
  const key = JSON.stringify([player || app, id, artist, title, album]);
  return {
    ...current,
    artist,
    album,
    key,
    sampled: performance.now(),
    started: current.playing || (previous?.key === key && previous.started),
    art: current.art ?? (previous?.key === key ? previous.art : undefined),
  };
}

// The subscription belongs to the reader, not the search screen. A resume
// invalidates both an outstanding read and any lookup for the previous sample.
export function useAndroidPlayback(call?: Call) {
  const [state, set] = useState<Playback>({ ready: !call });
  useEffect(() => {
    if (!call) return;
    const request = call;
    let generation = 0;
    let timer: number;
    let paused = false;
    let previous: Playing | undefined;
    async function readSession(current: number) {
      const session = await request<Session | null>(
        "now_playing",
        previous?.art ? "" : "with_art",
      );
      if (current !== generation) return;
      previous = session?.title ? sample(session, previous) : undefined;
      set({
        access: true,
        ready: true,
        track: previous,
        message: previous
          ? undefined
          : "No song available. Start playback in your music app.",
      });
    }
    async function enabled(current: number) {
      const access = await request<boolean>("now_playing_enabled");
      if (current !== generation) return false;
      if (!access) {
        previous = undefined;
        set({ access, ready: true });
      }
      return access;
    }
    function failed(current: number) {
      if (current !== generation) return;
      previous = undefined;
      set({
        ready: true,
        message:
          "Can't read playback yet. Check notification access for Liner now playing.",
      });
    }
    async function refresh() {
      clearTimeout(timer);
      const current = ++generation;
      if (paused || document.hidden) return;
      try {
        if (!(await enabled(current)) || current !== generation) return;
        await readSession(current);
      } catch {
        failed(current);
      }
      if (current === generation) timer = window.setTimeout(refresh, 500);
    }
    function visibility() {
      set((old) => ({ ...old, ready: false }));
      void refresh();
    }
    function pause() {
      paused = true;
      visibility();
    }
    function resume() {
      paused = false;
      visibility();
    }
    function unavailable() {
      set((old) => ({
        ...old,
        message:
          "Open Notification access in Android Settings and choose Liner now playing.",
      }));
    }
    window.addEventListener("liner-settings-unavailable", unavailable);
    window.addEventListener("liner-pause", pause);
    window.addEventListener("liner-resume", resume);
    document.addEventListener("visibilitychange", visibility);
    void refresh();
    return () => {
      generation++;
      clearTimeout(timer);
      window.removeEventListener("liner-settings-unavailable", unavailable);
      window.removeEventListener("liner-pause", pause);
      window.removeEventListener("liner-resume", resume);
      document.removeEventListener("visibilitychange", visibility);
    };
  }, [call]);
  return state;
}

export function songBars(
  song: { id: number },
  active: boolean,
  track?: Playing,
  info?: { duration?: number },
) {
  return {
    recording: JSON.stringify([song.id, track?.key, track?.duration]),
    clock: barClock(active, track, info?.duration),
  };
}
export function barClock(active: boolean, track?: Playing, duration = 0) {
  return {
    offset: 0,
    duration: track?.duration || duration,
    bpm: active ? track?.bpm : undefined,
    playing: active && !!track?.playing && track.positionKnown !== false,
    read: (now: number) => androidTime(active ? track : undefined, now),
  };
}

export function usePosition(track?: Playing) {
  const [now, setNow] = useState(() => performance.now());
  useEffect(() => {
    if (!track?.playing || track.positionKnown === false) return;
    const timer = window.setInterval(() => setNow(performance.now()), 150);
    return () => clearInterval(timer);
  }, [track?.playing, track?.positionKnown]);
  return androidTime(track, now);
}
export function androidTime(track: Playing | undefined, now: number) {
  if (!track || track.positionKnown === false) return;
  const elapsed = track.playing
    ? Math.min(1250, Math.max(0, now - track.sampled))
    : 0;
  return Math.max(
    0,
    Math.min(
      track.duration || Infinity,
      track.position + elapsed * (track.speed ?? 1),
    ),
  );
}
