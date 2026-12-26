import type { Track } from "./timing.ts";

function sameRecording(a: Track, b: Track) {
  return (
    a.player === b.player &&
    a.seekKey === b.seekKey &&
    a.id === b.id &&
    a.artist === b.artist &&
    a.title === b.title &&
    a.album === b.album
  );
}

// SONE 0.24 publishes one Position sample per second, and none while paused.
// A duplicate poll is not a new anchor. Use a monotonic clock between samples.
export class PlaybackClock {
  private last?: Track;
  private anchor = 0;
  private at = 0;
  private polled = 0;
  read(now: number) {
    const elapsed = this.last?.playing
      ? Math.min(1250, Math.max(0, now - this.at)) * (this.last.speed ?? 1)
      : 0;
    return Math.min(this.last?.duration || Infinity, this.anchor + elapsed);
  }
  update(track: Track, now: number) {
    const prev = this.last;
    const same = prev && sameRecording(prev, track);
    const predicted = this.read(now);
    if (!same || now - this.polled > 1500) {
      this.anchor = track.position;
      this.at = now;
    } else if (track.position !== prev.position) {
      // The update happened between polls. Smooth small sampling jitter but never smooth a seek.
      const estimate =
        track.position +
        (track.playing
          ? Math.min(100, (now - this.polled) / 2) * (track.speed ?? 1)
          : 0);
      const error = estimate - predicted;
      this.anchor =
        prev.playing && track.playing && Math.abs(error) < 120
          ? predicted + error * 0.25
          : estimate;
      this.at = now;
    } else if (track.playing !== prev.playing || track.speed !== prev.speed) {
      this.anchor = predicted;
      this.at = now;
    }
    this.last = track;
    this.polled = now;
  }
}
