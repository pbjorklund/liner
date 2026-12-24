import { ArrowUpRight, AudioLines, Settings2 } from "lucide-react";
export function Mast({
  status,
  playing = false,
  settings,
  genius,
  linkTitle,
}: {
  status: string;
  playing?: boolean;
  settings: () => void;
  genius?: () => void;
  linkTitle?: string;
}) {
  return (
    <header className="mast">
      <b>
        <AudioLines /> Liner
      </b>
      <span className={playing ? "on" : ""}>{status}</span>
      {genius && (
        <button className="genius-link" title={linkTitle} onClick={genius}>
          Genius
          <ArrowUpRight aria-hidden="true" />
        </button>
      )}
      <button aria-label="Settings" onClick={settings}>
        <Settings2 />
      </button>
    </header>
  );
}
