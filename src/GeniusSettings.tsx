import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { ArrowUpRight } from "lucide-react";
import { forgetContext } from "./contextCache.ts";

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
  const [available, setAvailable] = useState(false);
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
    request("connected")
      .then((ok) => {
        if (live && ok) setRevision(1);
      })
      .catch((e) => {
        if (live) setError(String(e));
      })
      .finally(() => {
        if (live) setSaving(false);
      });
    return () => {
      live = false;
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
      await forgetContext().catch(() =>
        setError("Could not clear the local annotation cache."),
      );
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

export function SignIn({ account }: { account: Account }) {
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
  if (!account.available)
    return <span>Browser sign-in is unavailable in this build.</span>;
  return (
    <button
      type="button"
      className="next"
      disabled={account.saving}
      onClick={() => void account.update()}
    >
      Sign in with Genius <ArrowUpRight aria-hidden="true" />
    </button>
  );
}

export function GeniusSettings({ account }: { account: Account }) {
  const { revision, saving, error, update } = account;
  return (
    <section className="card">
      <strong>
        Genius · {revision === null ? "Not connected" : "Connected"}
      </strong>
      <p>
        Song searches and requests for notes go directly to Genius. Liner keeps
        your connection in secure storage on this device.
      </p>
      {revision === null ? (
        <SignIn account={account} />
      ) : (
        <button type="button" disabled={saving} onClick={() => void update("")}>
          Disconnect
        </button>
      )}
      <details className="existing-token">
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
