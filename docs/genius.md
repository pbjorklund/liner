# Genius sign-in for Liner maintainers

The Liner sign-in service runs at `https://liner-genius.pbjorklund.workers.dev`. The [health check](https://liner-genius.pbjorklund.workers.dev/health) reports whether the service has the required settings. It cannot verify a Genius login.

Starting with v0.3.1, desktop and Android builds use [the same public address](../genius-origin.txt) by default. The v0.3.0 packages predate the service. Existing tokens still work, and local files need no account.

In a build with browser sign-in, listeners use their own Genius accounts. Only the operator registers an application. The [Genius API](https://docs.genius.com/) requires authentication and a separate license for commercial use. Check the [terms](https://genius.com/static/terms) before distributing a build.

## What runs where

1. On **Sign in with Genius**, the native app listens on a temporary port on `127.0.0.1`. It posts the port to `/v1/start` over HTTPS. The Worker creates a login that expires after three minutes and returns an authorization URL, a random state and a private proof.
2. The app checks the authorization URL before opening the system browser. Genius receives a request for an authorization code with no account, voting or editing scopes. The listener authorizes Liner on Genius, not in the WebView.
3. Genius redirects to the Worker's exact `/callback` URL. The Worker checks the state and sends the browser back to the original loopback port with a one-use receipt. This is why the browser must be on the same device as Liner.
4. The app submits the receipt and proof to `/v1/finish`. The Worker consumes the login before exchanging the code with Genius. It returns the listener's access token only to the native client. The app checks the token with a fixed search for `Liner` on Genius before replacing a saved connection.
5. The native client sends song searches, annotation requests and song and album lookups directly to Genius. The Worker has no proxy route for them. The WebView receives the connection status, not the OAuth token. The app closes the setup guide on success. **Reconnect Genius** starts a fresh exchange. Cancelling leaves the previous connection intact.

A SQLite-backed Durable Object holds each pending login. It deletes the login on use or on an expiry alarm. The Worker checks expiry even when the alarm is late. It does not save the returned access token. Keep request logging off: callback URLs can contain authorization codes. The rate limit applies per IP address at each Cloudflare location, not as a global spending cap.

## Album requests and saved data

Liner saves notes and summaries for songs the listener opens or follows. Both native clients disable automatic downloads for the rest of the album. The [public API reference](https://docs.genius.com/) doesn't list an album tracks endpoint. Before enabling those downloads, confirm a supported way to list tracks and permission to save their annotations offline. A successful sign-in alone establishes neither.

**Clear saved songs** removes downloaded lyrics and Genius data but keeps the connection. **Disconnect** removes the credential and Genius cache, not the downloaded lyrics. Neither action deletes the listener's own files.

## Test locally

From the repository root, use Node 24 or later:

```sh
npm ci --prefix worker --ignore-scripts
npm --prefix worker test
npm --prefix worker run check
```

The tests run the Worker in Miniflare with a fake Genius endpoint. The check runs a Wrangler dry run. Neither needs a Cloudflare login or a Genius credential. Run the [reader checks](../README.md#development) separately. On a disposable emulator with Chromium WebView Shell, the Android test command also opens the actual loopback return page using a synthetic receipt.

## Configure a release

1. Confirm the Cloudflare account with `npm --prefix worker run cf -- whoami`. Verify the account's Workers plan, its `workers.dev` subdomain, the `liner-genius` Worker name and the [configuration](../worker/wrangler.jsonc). The expected origin is `https://liner-genius.<subdomain>.workers.dev`, with no trailing slash. Do not guess the subdomain.
2. In [Genius API Clients](https://genius.com/api-clients), check that the Liner redirect matches the exact HTTPS origin followed by `/callback`. Use `GENIUS_CLIENT_ID`, `GENIUS_CLIENT_SECRET` and `GENIUS_REDIRECT_URI` from that same client. A client access token cannot replace the client secret. Do not put either in GitHub Actions, a local build variable, a screenshot or the repository.
3. Get approval for the specific deployment and separate approval for credential changes. Run `npm --prefix worker run cf -- deployments list` and record the previous version. For a first deployment or a credential change on Linux, pipe only the three approved fields as a JSON object from the credential store to `npm --prefix worker run cf -- deploy --secrets-file /dev/stdin`. This deploys the reviewed code and [secret bindings](https://developers.cloudflare.com/workers/configuration/secrets/) together. Do not load the project root's environment file.
4. For a code-only update, use `npm --prefix worker run cf -- deploy` instead. Verify the active version with `npm --prefix worker run cf -- deployments list` and the binding names with `npm --prefix worker run cf -- secret list`. Check `GET /health` at the approved origin and complete a browser sign-in in a private verification build.
5. Check that `genius-origin.txt` matches the approved origin. The manual build workflow uses that file without GitHub variables or secrets. For a private build, set `LINER_GENIUS_ORIGIN` in the build environment to override the address. Set it to an empty string to disable browser sign-in. Rebuild both clients after a change.
6. On clean desktop and Android installs, verify sign-in, song matching, context, notes, restart and disconnect. Test cancellation, timeout, rate limiting and offline local files. Cancel a reconnect and check that the original account still works. Disconnect during an album refresh, then restart offline and check that old notes haven't returned. Inspect the packages for secrets before release. Never capture the browser authorization screen or callback URL as evidence.

If a deployment fails, check the active version before retrying. With rollback approval, restore the last working version using `npm --prefix worker run cf -- rollback <version-id>` and repeat the health and sign-in checks. On a first deployment, withhold the origin from builds until the service works.
