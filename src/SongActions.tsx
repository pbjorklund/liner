import { FilePlus } from "lucide-react";
import type { useSongContext } from "./useSongContext.ts";

export function SongActions({
  source,
  attach,
  remove,
  connected,
  connect,
  choices,
}: {
  source?: string;
  attach: (file?: File) => Promise<void>;
  remove?: () => void;
  connected: boolean;
  connect: () => void;
  choices: ReturnType<typeof useSongContext>;
}) {
  const { hits, choose, setChoose, song, select } = choices;
  return (
    <>
      <nav className="actions utility">
        <label className="ghost">
          <FilePlus />
          {source ? "Replace LRC" : "Add LRC"}
          <input
            type="file"
            accept=".lrc"
            onChange={(e) => {
              attach(e.target.files?.[0]);
              e.target.value = "";
            }}
          />
        </label>
        {remove && <button onClick={remove}>Remove</button>}
        {!connected ? (
          <button className="ghost" data-close onClick={connect}>
            Connect Genius
          </button>
        ) : (
          hits.length > 0 && (
            <button className="ghost" onClick={() => setChoose(!choose)}>
              {song ? "Change match" : "Choose song"}
            </button>
          )
        )}
      </nav>
      {choose && hits.length > 0 && (
        <aside>
          {hits.map((h) => (
            <button key={h.id} onClick={() => select(h)}>
              {h.title} · {h.artist}
            </button>
          ))}
        </aside>
      )}
    </>
  );
}
