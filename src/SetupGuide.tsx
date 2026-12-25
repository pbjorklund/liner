import { useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  ArrowUpRight,
  AudioLines,
  Check,
  ChevronLeft,
  ChevronRight,
  ZoomIn,
  Copy,
} from "lucide-react";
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
  const slides = !phone ? desktop : window.LinerAndroid ? mobile : standalone;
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
function CopyField({ name, value }: { name: string; value: string }) {
  const [status, setStatus] = useState("");
  const ref = useRef<HTMLElement>(null);
  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setStatus("Copied");
    } catch {
      const selection = window.getSelection();
      if (ref.current && selection) {
        selection.removeAllRanges();
        selection.selectAllChildren(ref.current);
      }
      setStatus("Select and copy the value");
    }
  }
  return (
    <div className="copy-field">
      <button type="button" aria-label={"Copy " + name} onClick={copy}>
        <span>{name}</span>
        <Copy />
      </button>
      <code ref={ref}>{value}</code>
      <span role="status">{status}</span>
    </div>
  );
}
function ClientGuide({ launch }: { launch: () => void }) {
  return (
    <>
      <h2>Create a Genius API client</h2>
      <button className="setup-link" onClick={launch}>
        Open Genius API Clients <ArrowUpRight />
      </button>
      <ol>
        <li>
          Sign in. Choose <strong>New API Client</strong> or open an existing
          client.
        </li>
        <li>
          For a new client, tap each field name to copy its value.
          <CopyField name="App name" value="Liner" />
          <CopyField
            name="App website"
            value="https://github.com/pbjorklund/liner"
          />
          <CopyField
            name="Redirect URI (if required)"
            value="http://localhost"
          />
          Liner does not use a redirect.
        </li>
        <li>
          Save the client. Choose <strong>Generate Access Token</strong>, then
          copy the <strong>Client Access Token</strong>. Leave the client ID and
          client secret on Genius.
        </li>
      </ol>
    </>
  );
}
type Props = {
  phone?: boolean;
  connected: boolean;
  finish: () => void;
  openClients: () => Promise<void>;
  save: (value: string) => Promise<boolean>;
  error: string;
};
function TokenStep({
  phone,
  busy,
  error,
  connect,
}: {
  phone: boolean;
  busy: boolean;
  error: string;
  connect: (value: string) => Promise<void>;
}) {
  const [invalid, setInvalid] = useState(false);
  return (
    <form
      id="setup-token"
      onSubmit={(event) => {
        event.preventDefault();
        const value = String(
          new FormData(event.currentTarget).get("access"),
        ).trim();
        if (!value || /\s/.test(value)) {
          setInvalid(true);
          return;
        }
        setInvalid(false);
        void connect(value);
      }}
    >
      <h2>Connect Genius</h2>
      <p>
        Paste the client access token here. Liner checks it with Genius before
        saving it{" "}
        {phone ? "encrypted on this device" : "in your Linux login keyring"}.
      </p>
      <label htmlFor="setup-access">Client access token</label>
      <input
        id="setup-access"
        name="access"
        type="password"
        autoComplete="off"
        required
        disabled={busy}
        spellCheck={false}
      />
      <p>
        {phone
          ? "Searches go to Genius. Liner sends song details to LRCLIB for timed lyrics, never your files."
          : "Liner sends song titles and artists to Genius for annotations. It does not need your TIDAL credentials."}{" "}
        You can disconnect in Settings.
      </p>
      {invalid ? (
        <p role="alert">Paste only the client access token, without spaces.</p>
      ) : (
        error && <p role="alert">{error}</p>
      )}
    </form>
  );
}
function Controls({
  step,
  go,
  done,
  busy,
  finish,
}: {
  step: number;
  go: (n: number) => void;
  done: boolean;
  busy: boolean;
  finish: () => void;
}) {
  return (
    <footer>
      {step === 0 && done && (
        <button onClick={() => go(1)}>API client instructions</button>
      )}
      {step === 0 && !done && (
        <button onClick={() => go(2)}>I have a token</button>
      )}
      {(step === 1 || step === 2) && (
        <button disabled={busy} onClick={() => go(step - 1)}>
          Back
        </button>
      )}
      {step === 2 ? (
        <button
          disabled={busy}
          className="next"
          form="setup-token"
          type="submit"
        >
          {busy ? "Checking…" : "Check and save"}
        </button>
      ) : (
        <button
          className="next"
          onClick={() => (done ? finish() : go(step + 1))}
        >
          {done
            ? "Start reading"
            : step === 0
              ? "Set up Genius"
              : "Paste token"}{" "}
          <ChevronRight />
        </button>
      )}
    </footer>
  );
}
function progress(step: number, connected: boolean) {
  return step === 3
    ? "Connected"
    : connected
      ? "Quick tour"
      : "Step " + (step + 1) + " of 3";
}
export function SetupGuide({
  guide,
  ...props
}: Omit<Props, "finish"> & { guide: ReturnType<typeof useGuide> }) {
  return guide.visible ? <Guide {...props} finish={guide.finish} /> : null;
}
function Guide({
  phone = false,
  connected,
  finish,
  openClients,
  save,
  error,
}: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  const [step, setStep] = useState(0),
    [busy, setBusy] = useState(false),
    [issue, setIssue] = useState("");
  useLayoutEffect(() => {
    const el = ref.current!;
    el.showModal();
    return () => el.close();
  }, []);
  useLayoutEffect(() => {
    const el = ref.current!;
    el.scrollTop = 0;
    el.focus({ preventScroll: true });
  }, [step]);
  function go(next: number) {
    setIssue("");
    setStep(next);
  }
  async function connect(value: string) {
    setBusy(true);
    try {
      if (await save(value)) go(3);
    } finally {
      setBusy(false);
    }
  }
  return (
    <dialog
      className="setup"
      aria-label="Liner setup"
      ref={ref}
      onCancel={(event) => {
        if (event.target !== event.currentTarget) return;
        event.preventDefault();
        if (!busy) finish();
      }}
    >
      <header>
        <b>
          <AudioLines />
          Liner
        </b>
        <span>{progress(step, connected)}</span>
        {step !== 3 && (
          <button disabled={busy} onClick={finish}>
            {connected ? "Close" : "Skip for now"}
          </button>
        )}
      </header>
      {step === 0 && <Tour phone={phone} />}
      {step === 1 && (
        <ClientGuide
          launch={() =>
            void openClients().catch(() =>
              setIssue("Open https://genius.com/api-clients in your browser."),
            )
          }
        />
      )}
      {step === 2 && (
        <TokenStep phone={phone} error={error} connect={connect} busy={busy} />
      )}
      {step === 3 && (
        <>
          <h2>
            <Check /> Genius connected
          </h2>
          <p>
            {phone
              ? "Search for a song and select a result. Liner looks for timed lyrics automatically."
              : "Start a track in SONE. Liner will look for matching annotations. If it picks the wrong song, use Track options to change the match."}
          </p>
        </>
      )}
      {issue && <p role="alert">{issue}</p>}
      <Controls
        step={step}
        go={go}
        busy={busy}
        finish={finish}
        done={connected || step === 3}
      />
      {step === 0 && !connected && (
        <small>
          {phone
            ? "You can read local files without Genius."
            : "You can follow lyrics without Genius."}{" "}
          Reopen this guide in Settings.
        </small>
      )}
    </dialog>
  );
}
