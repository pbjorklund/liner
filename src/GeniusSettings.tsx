import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { ArrowUpRight } from "lucide-react";
import { forgetContext } from "./contextCache.ts";
import { announce, onCacheChange } from "./cacheEvents.ts";

type Action =
  "connected" | "save" | "sign_in_ready" | "sign_in" | "cancel_sign_in";
type Request = (action: Action, value?: string) => Promise<boolean>;
const desktop: Request = async (action, value) => {
  if (action === "connected") return invoke("has_token");
  if (action === "save") {
    await invoke("set_secret", { value });
    return Boolean(value);
  }
  return invoke(action);
};

export function useGeniusAccount(
  request: Request = desktop,
  changed?: (connected: boolean) => void,
) {
  const [revision, setRevision] = useState<number | null>(null);
  const [available, setAvailable] = useState<boolean | null>(null);
  const [saving, setSaving] = useState(true);
  const [waiting, setWaiting] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    let live = true;
    request("sign_in_ready")
      .then((ok) => {
        if (live) setAvailable(ok === true);
      })
      .catch(() => {
        if (live) setAvailable(false);
      });
    let generation = 0;
    function check() {
      const current = ++generation;
      request("connected")
        .then((ok) => {
          if (live && current === generation) setRevision(ok ? 1 : null);
        })
        .catch((e) => {
          if (live && current === generation) setError(String(e));
        })
        .finally(() => {
          if (live && current === generation) setSaving(false);
        });
    }
    const unsubscribe = onCacheChange((change, remote) => {
      if (!remote) return;
      if (change === "account") {
        generation++;
        setRevision(null);
      }
      if (change === "accountReady") check();
    });
    check();
    return () => {
      live = false;
      unsubscribe();
    };
  }, [request]);
  async function update(value?: string) {
    if (saving) return false;
    setSaving(true);
    setWaiting(value === undefined);
    setError("");
    try {
      const connected =
        value === undefined
          ? await request("sign_in")
          : await request("save", value);
      if (value !== "" && connected !== true)
        throw Error("Sign-in did not finish. Try again.");
      announce("account");
      await forgetContext().catch(() =>
        setError("Could not clear the local annotation cache."),
      );
      announce("accountReady");
      setRevision((prev) => (connected ? (prev ?? 0) + 1 : null));
      changed?.(connected);
      return true;
    } catch (e) {
      setError(String(e));
      return false;
    } finally {
      setWaiting(false);
      setSaving(false);
    }
  }
  function cancel() {
    void request("cancel_sign_in").catch(() =>
      setError(
        "Could not cancel sign-in. Close the browser tab and wait for it to expire.",
      ),
    );
  }
  return { revision, saving, error, update, available, waiting, cancel };
}
export type Account = ReturnType<typeof useGeniusAccount>;

export function SignIn({
  account,
  onConnected,
}: {
  account: Account;
  onConnected?: () => void;
}) {
  if (account.waiting)
    return (
      <>
        <span role="status">
          Approve access in your browser, then return to Liner.
        </span>
        <button type="button" onClick={account.cancel}>
          Cancel sign-in
        </button>
      </>
    );
  if (account.available === null)
    return <span role="status">Checking browser sign-in…</span>;
  if (!account.available)
    return <span>Browser sign-in is unavailable in this build.</span>;
  return (
    <button
      type="button"
      className="next"
      disabled={account.saving}
      onClick={async () => {
        if (await account.update()) onConnected?.();
      }}
    >
      {account.revision === null ? "Sign in with Genius" : "Reconnect Genius"}{" "}
      <ArrowUpRight aria-hidden="true" />
    </button>
  );
}

export function SignInNotice() {
  return (
    <>
      Sign in to Genius in this device's browser. Liner's sign-in service on
      Cloudflare exchanges a one-time code for your access token. The app checks
      access by searching Genius for "Liner".
    </>
  );
}

export function openTokenSettings(show: (value: boolean) => void) {
  show(true);
  requestAnimationFrame(() => {
    const details =
      document.querySelector<HTMLDetailsElement>(".existing-token");
    if (!details) return;
    details.open = true;
    details.querySelector("input")?.focus();
  });
}
export function GeniusSettings({ account }: { account: Account }) {
  const { revision, saving, error, update } = account;
  return (
    <section className="card">
      <strong>
        Genius · {revision === null ? "Not connected" : "Connected"}
      </strong>
      {account.available && (
        <p>
          <SignInNotice />
        </p>
      )}
      <p>
        Liner sends searches, song IDs and album IDs directly to Genius. It
        saves notes on this device for offline reading. Disconnect to remove
        your credentials and saved notes.
      </p>
      {(revision === null || account.available) && <SignIn account={account} />}
      {revision !== null && (
        <button type="button" disabled={saving} onClick={() => void update("")}>
          Disconnect
        </button>
      )}
      <details
        className="existing-token"
        onToggle={(event) => {
          if (!event.currentTarget.open) {
            const field = event.currentTarget.querySelector("input");
            if (field) field.value = "";
          }
        }}
      >
        <summary>Use an existing token</summary>
        <input
          name="token"
          type="password"
          placeholder="Genius client access token"
          aria-label="Genius client access token"
          autoComplete="off"
          required
          disabled={saving}
        />
        <button type="submit" disabled={saving}>
          Save
        </button>
      </details>
      {error && <p role="alert">{error}</p>}
    </section>
  );
}
