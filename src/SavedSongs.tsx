import { useState } from "react";
import { announce } from "./cacheEvents.ts";
import { forgetLyrics } from "./lyricsCache.ts";
import { forgetContext } from "./contextCache.ts";

export function SavedSongs() {
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  async function clear() {
    setBusy(true);
    announce("songs");
    const results = await Promise.allSettled([forgetContext(), forgetLyrics()]);
    const failed = results.some((result) => result.status === "rejected");
    setMessage(
      failed
        ? "Could not clear all saved songs. Close other Liner windows and try again."
        : "Saved songs cleared.",
    );
    setBusy(false);
    setConfirm(false);
  }
  return (
    <section className="saved-songs">
      <strong>Saved songs</strong>
      <p>
        Clear downloaded lyrics, saved matches, notes and album details from
        this device. Your files, settings and Genius connection stay.
      </p>
      {confirm ? (
        <nav>
          <button type="button" disabled={busy} onClick={clear}>
            Confirm clear
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => setConfirm(false)}
          >
            Cancel
          </button>
        </nav>
      ) : (
        <button
          type="button"
          onClick={() => {
            setMessage("");
            setConfirm(true);
          }}
        >
          Clear saved songs
        </button>
      )}
      {message && <p role="status">{message}</p>}
    </section>
  );
}
