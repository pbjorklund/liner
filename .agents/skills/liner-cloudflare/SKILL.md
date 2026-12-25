---
name: liner-cloudflare
description: Configures, tests and operates Liner's Genius authentication Worker with Wrangler. Use for Cloudflare accounts, OAuth callbacks, Worker secrets and deployment, not GitHub Pages or ordinary reader tests.
---

# Operate the Genius Worker

Run these commands from the Liner repository root. The Worker has its own lockfile. Do not install Wrangler globally or load the repository's root environment into it.

## Local checks

1. Run `npm ci --prefix worker --ignore-scripts` and `npm --prefix worker run cf -- --version`. Use the locked CLI.
2. Run `npm --prefix worker test` and `npm --prefix worker run check`. The latter must only build a dry run. Test with synthetic credentials and a fake upstream. Check successful, refused, expired and rate-limited requests.
3. Verify that app packages and the static site contain no secret, reusable bearer token or local environment file. A public OAuth client ID is not a client secret.

## Account and deployment boundaries

- Read `docs/genius.md` from the repository root for the three required bindings and callback contract. Use `npm --prefix worker run cf -- whoami` to confirm the intended account privately. If signed out, stop before remote changes. Only start `npm --prefix worker run cf -- login --scopes account:read user:read workers_scripts:write` with permission. The account owner completes browser authorization.
- Before changing the service, verify the Worker name, account, endpoint, registered redirect and source revision. Get explicit permission for the specific deployment and separate authorization for credential or DNS changes. Do not upgrade the account or enable paid features.
- Use Wrangler secret bindings. Pipe only the approved field from the approved store over standard input. Never pass secret values in arguments or put them in the app, Pages, logs or build variables. Check binding names with `npm --prefix worker run cf -- secret list`. Do not print values.
- Before deployment, run `npm --prefix worker run cf -- deployments list` and identify the rollback version. Deploy only the reviewed revision with `npm --prefix worker run cf -- deploy`. Check the recorded version and the live authentication flow. If the result is uncertain, inspect active deployments before retrying. Roll back only with approval.
