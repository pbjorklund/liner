import type { Track } from "./timing.ts";

function sameRecording(a: Track, b: Track) {
  return (
    a.seekKey === b.seekKey &&
    a.id === b.id &&
    a.album === b.album &&
    a.title === b.title &&
    a.artist === b.artist &&
    a.player === b.player &&
    a.positionKnown === b.positionKnown
  );
}
export function barPlayback(track: Track, timerClock?: PlaybackClock) {
  const clock = track.positionKnown === false ? undefined : timerClock;
  const read = (now: number) => clock?.read(now);
  return {
    read,
    playing: !!clock && track.playing,
    duration: track.duration,
    bpm: track.bpm,
  };
}

// SONE 0.24 publishes one Position sample per second, and none while paused.
// A duplicate poll is not a new anchor. Use a monotonic clock between samples.
export class PlaybackClock {
  private last?: Track;
  private anchor = 0;
  private at = 0;
  private polled = 0;
  private repeated = false;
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
      this.anchor = this.position(track, prev, now, predicted);
      this.at = now;
    } else if (track.playing !== prev.playing || prev.speed !== track.speed) {
      this.anchor = predicted;
      this.at = now;
    }
    this.repeated =
      !!same &&
      track.playing &&
      prev.playing &&
      track.position === prev.position &&
      now - this.polled <= 1500;
    this.last = track;
    this.polled = now;
  }
  private position(track: Track, prev: Track, now: number, predicted: number) {
    const speed = track.speed ?? 1;
    const delta = track.position - prev.position;
    // Fresh polls, transitions and seeks give a position, not a time range.
    if (
      !this.repeated ||
      !track.playing ||
      prev.speed !== track.speed ||
      delta <= 0 ||
      delta > 1250 * speed
    )
      return track.position;
    // After duplicate polls the sample changed sometime in the last poll
    // interval. Keep a running clock inside those bounds instead of adding
    // half a poll each time. Different poll phases tighten the bounds.
    const latest = track.position + Math.min(200, now - this.polled) * speed;
    return Math.max(track.position, Math.min(predicted, latest));
  }
}
