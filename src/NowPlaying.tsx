import type { Track } from "./timing.ts";
const clock = (ms: number) =>
  Math.floor(ms / 60000) +
  ":" +
  String(Math.floor(ms / 1000) % 60).padStart(2, "0");
export function NowPlaying({
  track,
  position,
}: {
  track: Track;
  position: number;
}) {
  return (
    <div className="song">
      {track.art ? (
        <img className="cover" src={track.art} alt="" />
      ) : (
        <div className="cover blank" aria-hidden="true">
          ♪
        </div>
      )}
      <div>
        <h1>{track.title}</h1>
        <p>
          {track.artist}
          {track.album ? " · " + track.album : ""}
        </p>
        <div className="time">
          <span>{clock(position)}</span>
          <div>
            <i
              style={{
                width:
                  ((position / (track.duration || 1)) * 100).toFixed(1) + "%",
              }}
            />
          </div>
          <span>{clock(track.duration)}</span>
        </div>
      </div>
    </div>
  );
}
