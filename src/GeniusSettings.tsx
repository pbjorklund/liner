import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
export function useGeniusAccount() {
  const [revision, setRevision] = useState<number | null>(null),
    [saving, setSaving] = useState(true),
    [error, setError] = useState("");
  useEffect(() => {
    invoke<boolean>("has_token")
      .then((ok) => {
        if (ok) setRevision(1);
      })
      .catch((e) => setError(String(e)))
      .finally(() => setSaving(false));
  }, []);
  async function update(value: string) {
    setSaving(true);
    setError("");
    try {
      await invoke("set_secret", { value });
      setRevision((prev) => (value ? (prev ?? 0) + 1 : null));
      return true;
    } catch (e) {
      setError(String(e));
      return false;
    } finally {
      setSaving(false);
    }
  }
  return { revision, saving, error, update };
}
export function GeniusSettings({
  account,
}: {
  account: ReturnType<typeof useGeniusAccount>;
}) {
  const { revision, saving, error, update } = account;
  return (
    <section className="card">
      <strong>
        Genius · {revision === null ? "Not connected" : "Token saved"}
      </strong>
      <p>
        Liner stores your token in your Linux login keyring. When connected,
        Liner sends track titles and artists to Genius.
      </p>
      <input
        name="token"
        type="password"
        autoComplete="off"
        placeholder={
          revision === null
            ? "Genius client access token"
            : "Replace Genius token"
        }
        required
        disabled={saving}
      />
      <button disabled={saving}>Save</button>
      {revision !== null && (
        <button type="button" disabled={saving} onClick={() => void update("")}>
          Disconnect
        </button>
      )}
      {error && <p role="alert">{error}</p>}
    </section>
  );
}
