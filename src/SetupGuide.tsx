import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { AudioLines, ChevronLeft, ChevronRight, ZoomIn } from "lucide-react";
import { SignIn, type Account } from "./GeniusSettings.tsx";
import "./setup.css";
const desktop = [
  {
    image: new URL("../docs/screenshots/follow.png", import.meta.url).href,
    title: "Follow a song",
    text: "Play a song in SONE. Liner follows the current line and shows its Genius note beside it. Click lyric text to seek in SONE.",
  },
  {
    image: new URL("../docs/screenshots/pin.png", import.meta.url).href,
    title: "Keep your place",
    text: "Click a blue number or its note to pin a passage. The dashed line marks your place while the gold highlight follows playback. Choose Resume live to catch up.",
  },
  {
    image: new URL("../docs/screenshots/tv.png", import.meta.url).href,
    title: "Read from the couch",
    text: "Choose Settings → Enter TV mode. Use the arrow keys to browse notes, Enter to follow again and Esc to exit.",
  },
  {
    image: new URL("../docs/screenshots/artwork.png", import.meta.url).href,
    title: "Explore the sleeve",
    text: "Click the cover to zoom in. Choose a pressing and use the arrows to browse available inserts and booklet scans.",
  },
];
const mobile = [
  {
    image: new URL("../docs/screenshots/android.png", import.meta.url).href,
    title: "Read a song",
    text: "Select a song on Genius. Liner shows saved lyrics first and checks LRCLIB for updates. You can also open your own LRC or TXT file.",
  },
  {
    image: new URL("../docs/screenshots/android-collapsed.png", import.meta.url)
      .href,
    title: "Choose how much to read",
    text: "Tap a contributor to fold one note. Use Collapse all or Expand all for the whole song. Tap the cover to browse album artwork.",
  },
];
const android = [
  {
    ...mobile[0],
    title: "Follow your music",
    text: "Grant notification access to Liner now playing. Liner reads song details, not notifications. With Genius connected, it opens each matching song and follows timed lyrics from LRCLIB.",
  },
  mobile[1],
];
const standalone = [
  {
    ...mobile[0],
    image: new URL("../docs/screenshots/reader.png", import.meta.url).href,
  },
  {
    ...mobile[1],
    image: new URL("../docs/screenshots/reader-collapsed.png", import.meta.url)
      .href,
    text: "Click a contributor to fold a note. Choose Collapse all to read just the lyrics, or Expand all to bring every note back.",
  },
];
const seen = "liner.guide.seen";
export function useGuide(ready: boolean, connected: boolean) {
  const [visible, show] = useState(false);
  const checked = useRef(false);
  useEffect(() => {
    if (!ready || checked.current) return;
    checked.current = true;
    if (connected) {
      localStorage.setItem(seen, "1");
      return;
    }
    if (!localStorage.getItem(seen)) show(true);
  }, [ready, connected]);
  return {
    visible,
    replay: () => show(true),
    finish: () => {
      localStorage.setItem(seen, "1");
      show(false);
    },
  };
}
function Tour({ phone }: { phone: boolean }) {
  const slides = !phone ? desktop : window.LinerAndroid ? android : standalone;
  const [index, setIndex] = useState(0);
  const zoom = useRef<HTMLDialogElement>(null);
  const slide = slides[index];
  return (
    <div className="tour">
      <button
        className="tour-preview"
        aria-label="Enlarge screenshot"
        onClick={() => zoom.current?.showModal()}
      >
        <img src={slide.image} alt={slide.title} />
        <ZoomIn />
      </button>
      <dialog
        className="tour-zoom"
        aria-label="Screenshot"
        ref={zoom}
        onClick={() => zoom.current?.close()}
      >
        <button>Close preview</button>
        <img src={slide.image} alt={slide.title} />
      </dialog>
      <div className="tour-copy">
        <div aria-live="polite">
          <h2>{slide.title}</h2>
          <p>{slide.text}</p>
        </div>
        <nav aria-label="Reader screenshots">
          <button
            aria-label="Previous screenshot"
            disabled={index === 0}
            onClick={() => setIndex(index - 1)}
          >
            <ChevronLeft />
          </button>
          <span>
            {index + 1} / {slides.length}
          </span>
          <button
            aria-label="Next screenshot"
            disabled={index === slides.length - 1}
            onClick={() => setIndex(index + 1)}
          >
            <ChevronRight />
          </button>
        </nav>
      </div>
    </div>
  );
}
export function SetupGuide({
  guide,
  account,
  phone = false,
}: {
  guide: ReturnType<typeof useGuide>;
  account: Account;
  phone?: boolean;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const el = dialog.current;
    if (!guide.visible || !el) return;
    el.showModal();
    el.focus({ preventScroll: true });
    return () => el.close();
  }, [guide.visible]);
  if (!guide.visible) return null;
  const connected = account.revision !== null;
  return (
    <dialog
      className="setup"
      aria-label="Liner setup"
      ref={dialog}
      onCancel={(event) => {
        if (event.target !== event.currentTarget) return;
        event.preventDefault();
        if (account.waiting) account.cancel();
        else guide.finish();
      }}
    >
      <header>
        <b>
          <AudioLines /> Liner
        </b>
        <button type="button" disabled={account.waiting} onClick={guide.finish}>
          {connected ? "Close" : "Skip for now"}
        </button>
      </header>
      <Tour phone={phone} />
      <footer>
        {connected ? (
          <>
            <span role="status">Genius connected</span>
            <button type="button" className="next" onClick={guide.finish}>
              Start reading
            </button>
          </>
        ) : (
          <SignIn account={account} />
        )}
      </footer>
      {account.error && <p role="alert">{account.error}</p>}
      {!connected && (
        <small>
          {phone
            ? "You can open local lyrics without signing in."
            : "You can follow lyrics without signing in."}{" "}
          Reopen this guide in Settings.
        </small>
      )}
      {!connected && account.available && (
        <small>
          Liner uses its sign-in service once to connect your account. After
          that, searches go directly to Genius.
        </small>
      )}
    </dialog>
  );
}
