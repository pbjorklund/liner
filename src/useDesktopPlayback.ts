import { invoke } from "@tauri-apps/api/core";
import { useEffect, useState } from "react";
import { loadPlayer, savePlayer, type Choice } from "./PlayerSetting.tsx";
import { PlaybackClock } from "./playbackClock.ts";
import type { Track } from "./timing.ts";

export type DesktopTrack = Track & {
  player: string;
  seekKey: string;
  session: string | null;
  positionKnown: boolean;
};

type Selection = { player: Choice; session?: string };
type View = {
  track?: DesktopTrack;
  position?: number;
  clock?: PlaybackClock;
  status: string;
  alternate?: string;
};
const connecting: View = { status: "Connecting…" };

function waiting(player: Choice, session?: string) {
  if (session)
    return `The selected tab in ${player.label} is no longer sharing playback. Return to it or choose another source in Settings.`;
  return player.name
    ? `Waiting for ${player.label}. Start a track to connect.`
    : "Nothing is playing. Start a track in any player.";
}

// A browser can publish several tabs through one MPRIS player. Keep only the
// explicitly chosen session in memory, even across a temporary disconnect.
function subscription({ player, session }: Selection) {
  let clock = new PlaybackClock();
  return (track: DesktopTrack | null): View => {
    if (!track || (player.name && player.name !== track.player)) {
      clock = new PlaybackClock();
      return { status: waiting(player, session) };
    }
    if (player.name && track.session) session ??= track.session;
    if (session && session !== track.session) {
      clock = new PlaybackClock();
      return {
        status: waiting(player, session),
        alternate: track.session ?? undefined,
      };
    }
    if (track.positionKnown === false) {
      clock = new PlaybackClock();
      return { track, status: "" };
    }
    const now = performance.now();
    clock.update(track, now);
    return { track, clock, position: clock.read(now), status: "" };
  };
}

function useSessionArt(track?: DesktopTrack) {
  const [cover, setCover] = useState<{ key: string; art: string }>();
  const player = track?.player,
    seekKey = track?.seekKey;
  useEffect(() => {
    if (!window.linerWindows || !player || !seekKey) return;
    let stopped = false;
    invoke<string | null>("session_art", { player, seekKey })
      .then((art) => {
        if (!stopped && art) setCover({ key: seekKey, art });
      })
      .catch(() => {
        /* The player may stop sharing its thumbnail. */
      });
    return () => {
      stopped = true;
    };
  }, [player, seekKey]);
  return track && cover && cover.key === seekKey
    ? { ...track, art: cover.art }
    : track;
}

export function useDesktopPlayback() {
  const [selection, setSelection] = useState<Selection>(() => ({
    player: loadPlayer(),
  }));
  const [view, setView] = useState<View>(connecting);
  const [saveError, setSaveError] = useState("");
  const { player } = selection;
  useEffect(() => {
    let stopped = false;
    let timer: number;
    const sample = subscription(selection);
    function update(view: View, delay = 150) {
      if (stopped) return;
      setView(view);
      timer = window.setTimeout(poll, delay);
    }
    async function poll() {
      try {
        const track = await invoke<DesktopTrack | null>("playback", {
          player: player.name || null,
        });
        update(sample(track));
      } catch (error) {
        update(
          { ...sample(null), status: String(error) },
          window.linerWindows ? 2000 : 150,
        );
      }
    }
    void poll();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [selection, player]);

  function choosePlayer(next: Choice) {
    try {
      savePlayer(next);
      setSaveError("");
    } catch {
      setSaveError(
        "Can't save the playback source. This choice lasts until you close Liner.",
      );
    }
    const session =
      next.name === view.track?.player
        ? (view.track.session ?? undefined)
        : undefined;
    setSelection({ player: next, session });
    setView(connecting);
  }
  function switchTab() {
    setSelection({ player, session: view.alternate });
    setView(connecting);
  }
  const track = useSessionArt(view.track);
  return {
    ...view,
    track,
    player,
    choosePlayer,
    saveError,
    followTab: view.alternate ? switchTab : undefined,
  };
}
