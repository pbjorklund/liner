import { Cover } from "./Cover.tsx";
import { ReleaseDate } from "./ReleaseDate.tsx";
import type { Track } from "./timing.ts";
const clock = (ms: number) =>
  Math.floor(ms / 60000) +
  ":" +
  String(Math.floor(ms / 1000) % 60).padStart(2, "0");
export function NowPlaying({
  track,
  position,
  songDate,
}: {
  songDate?: string;
  track: Track;
  position?: number;
}) {
  return (
    <div className="song">
      {track.art ? (
        <Cover
          key={track.art}
          src={track.art}
          album={track.album}
          artist={track.albumArtist || track.artist}
        />
      ) : (
        <div className="cover blank" aria-hidden="true">
          ♪
        </div>
      )}
      <div>
        <h1>{track.title}</h1>
        <p>
          <span>
            {track.artist}
            {track.album ? " · " + track.album : ""}
          </span>
          <ReleaseDate date={songDate?.trim() || track.date} />
        </p>
        {position === undefined ? (
          <small>Playback position unavailable</small>
        ) : (
          <div className="time">
            <span>{clock(position)}</span>
            {track.duration > 0 && (
              <>
                <div>
                  <i
                    style={{
                      width:
                        ((position / track.duration) * 100).toFixed(1) + "%",
                    }}
                  />
                </div>
                <span>{clock(track.duration)}</span>
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
