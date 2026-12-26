import { ArrowUpRight, AudioLines, Settings2 } from "lucide-react";
declare global {
  interface Window {
    linerWindows?: boolean;
  }
}
function ReaderSwitch() {
  const standalone = location.pathname.endsWith("/reader.html");
  return (
    <button
      title={
        standalone ? "Follow Windows playback" : "Open the standalone reader"
      }
      onClick={() => location.assign(standalone ? "index.html" : "reader.html")}
    >
      {standalone ? "Follow" : "Reader"}
    </button>
  );
}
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
      {window.linerWindows && <ReaderSwitch />}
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
