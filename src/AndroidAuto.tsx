import { useEffect, useState } from "react";
import { onCacheChange } from "./cacheEvents.ts";
import type { Playing } from "./useAndroidPlayback.ts";
import type { usePhoneSearch } from "./usePhoneSearch.ts";

declare global {
  interface Window {
    LinerAuto?: {
      enabled(): boolean;
      setEnabled(enabled: boolean): boolean;
      share(selection: string): void;
      forget(): void;
    };
  }
}

const link = window.LinerAuto;

// A manual recording choice or file belongs to this player and track only.
// This handoff is in process memory, never IndexedDB or a network request.
export function useAutoLink(
  { song, live }: ReturnType<typeof usePhoneSearch>,
  track: Playing | undefined,
  source: string,
) {
  const key = (song ? live : track)?.key;
  const [enabled, setEnabled] = useState(() => link?.enabled() ?? false);
  const [error, setError] = useState(false);
  useEffect(() => {
    if (!link || !enabled) return;
    const selected = song && {
      id: song.id,
      title: song.title,
      artist: song.artist,
    };
    link.share(
      key && (selected || source)
        ? JSON.stringify({ key, song: selected, source })
        : "",
    );
    return () => link.share("");
  }, [enabled, key, song, source]);
  useEffect(() => {
    if (!link) return;
    return onCacheChange((change) => {
      if (change === "songs" || change === "account") link.forget();
    });
  }, []);
  if (!link) return;
  return {
    enabled,
    error,
    toggle() {
      const saved = link?.setEnabled(!enabled);
      setEnabled(link?.enabled() ?? false);
      setError(!saved);
    },
  };
}

export function AndroidAuto({
  settings,
}: {
  settings: ReturnType<typeof useAutoLink>;
}) {
  if (!settings) return null;
  const { enabled, error, toggle } = settings;
  return (
    <section className="card">
      <strong>Android Auto · Experimental</strong>
      <p id="car-privacy">
        Read only while parked. Open Lyrics to follow up to four lines at a
        time. Tap either lyric row for song details. Anyone in the car can see
        the lyrics and notes, including lines from your local file.
      </p>
      <p id="car-access">
        With notification access, Liner can follow your player while the phone
        is locked. When Android Auto requests lyrics, Liner checks your saved
        songs first. If you connect Genius, Liner can also look up missing notes
        on Genius and timed lyrics on LRCLIB.
      </p>
      <button
        type="button"
        role="switch"
        aria-checked={enabled}
        aria-label="Show lyrics on Android Auto"
        aria-describedby="car-privacy car-access"
        onClick={toggle}
      >
        Show lyrics on Android Auto · {enabled ? "On" : "Off"}
      </button>
      {error && (
        <p role="alert">Could not save the Android Auto setting. Try again.</p>
      )}
    </section>
  );
}
