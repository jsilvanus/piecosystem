# Service tokens for the Pi-to-VPS relays

Status: plan only, nothing implemented, nothing deployed. Written 2026-11-30. Companion to [`tunnus-sign-in-plan.md`](tunnus-sign-in-plan.md) (people and AI clients) and to Tunnus's `docs/stt-capability-plan.md` (the `client_credentials` grant, Tunnus PR 40, and the transcription capability, `web-radio-relay` PR 14).

This plan covers **machines**: the calls between the church Pi and the public VPS that today use shared keys or trust the tunnel. It moves them to Tunnus **service tokens** (client credentials, short lived, scoped, revocable). People keep signing in as they do today (PIN on the picontrol listeners, Tunnus sign-in on the Canva listener).

**Nothing church-specific in this repo.** Host names, IPs, client ids and secrets, group names and the tunnel users live in the Pi environment and in the private `jsilvanus/keskuskirkko` repo. This document uses placeholders such as `<issuer>`, `<relay host>` and `<vps host>`.

## 1. What Tunnus now offers (read from its repo, not run)

- `client_credentials` grant for **service clients** only: `grant_types` is exactly `["client_credentials"]`, secret auth, a `scope` list and a non-empty `allowed_resources`. Another resource answers `invalid_target`, another scope `invalid_scope`.
- The token is an RS256 JWT, 10 minutes, with `aud`, `scope`, `client_id`, `sub` = client id and **no user claims** (no `email`, no `groups`). No refresh token, no introspection or revocation endpoint: the short life and disabling the client are the revocation.
- Service scopes never reach a person's token. Today the scope list is fixed in Tunnus (`stt:use`, `stt:read`, `stt:admin`), so **new scopes need a Tunnus change** (section 5, dependency D1).
- Zero-dependency helpers: `createServiceTokenSource` (cached client credentials) and `createTokenVerifier` (JWKS, `iss`, `aud`, `exp`, scope).
- Discovery: `GET /api/v1/discovery?fresh=<seconds>` hides services that stopped heartbeating, so a catalog can show a dead tunnel as down.
- Not deployed: Tunnus 0.13.0 and the client records are deploy work for the Tunnus deploy project.

## 2. Inventory: what the machines use today

| # | Path | Direction | Credential today | Verified where | Gap |
|---|---|---|---|---|---|
| 1 | Canva plugin to pigateway Canva-only listener (`PIGATEWAY_CANVA_TUNNEL_PORT`, port map `3010`), via public reverse proxy, VPS forward, reverse SSH to the Pi | VPS to Pi | `PIGATEWAY_API_KEY` (shared), Canva user token, or Tunnus sign-in token (`PIGATEWAY_CANVA_OIDC`) | pigateway, per request; the listener ignores the allow-list and `X-Forwarded-For` | A shared key can open the listener (`PIGATEWAY_CANVA_TUNNEL_API_KEY_FALLBACK=true`). Callers are people, so this is a people problem already solved by Tunnus sign-in. |
| 2 | picontrol UI relay listener (`PIGATEWAY_UI_RELAY_PORT`, `3012`), same tunnel | VPS to Pi | One shared PIN, 24 h session; the gateway adds its own API key in process | pigateway | People only. Stays as is. |
| 3 | pigateway to web-radio-relay lifecycle (`PIGATEWAY_RADIO_RELAY_API_URL` + `PIGATEWAY_RADIO_RELAY_API_TOKEN`) | Pi to VPS | One bearer token, presumably the relay's admin token (check the Pi env) | relay | Full-power token on the Pi. A leaked Pi env owns the relay. |
| 4 | web-radio-relay pulls pigateway events (`GATEWAY_EVENTS_URL`, `GATEWAY_TOKEN`: transcript, rundown, translation, graphic) | VPS to Pi, through the tunnel | Gateway API key as bearer | pigateway main API | The relay holds the shared gateway key, which also opens every control write. |
| 5 | Captions pushed to the relay `POST /api/v1/captions` | Pi to VPS | Relay token | relay | Same as 3. |
| 6 | Media publish (PiPGM, pivoice) to the relay through the tunnel to MediaMTX (loopback) | Pi to VPS | Relay-issued `stream:<name>:publish` token checked by the MediaMTX auth hook (planned, behind `MEDIAMTX=on`); nginx-rtmp today trusts loopback | relay hook | A stream name is not a secret until the hook is on. |
| 7 | piprogram publish switch `GET/PUT /api/v1/pipgm/publish` (and per feed) | Browser or MCP to pigateway to piprogram; pigateway passes it through the relay listener too | piprogram `apiKey` for writes (reads open), pigateway adds `PIGATEWAY_PIPROGRAM_API_KEY` | piprogram | One key for every caller; picontrol-mcp, pitimer and the UI cannot be told apart or revoked separately. |
| 8 | The tunnel itself (reverse SSH carrying the radio forward and the Canva and picontrol forwards) | Pi to VPS | SSH key with `permitopen` limits | sshd | Transport only. Every caller through it looks like loopback, so the tunnel can never be the authentication. |
| 9 | Saarnavideo, Sissi to relay transcription | VPS to VPS | Tunnus client credentials (already built) | relay | None; this is the model for the rest. |

Everything on the Pi keeps working without pigateway (project rule). Pimatrix, piprogram, pitube and the others have their own keys and listeners; nothing below makes an app depend on pigateway or on Tunnus being up to do its local job.

## 3. Design

### 3.1 Rules

1. **Verify at the edge that owns the resource, never in the tunnel.** VPS to Pi calls are verified by the Pi service that serves them (pigateway, piprogram). Pi to VPS calls are verified by the relay. A request through the tunnel proves nothing about its caller.
2. **One client per caller, not per target.** `pigateway`, `web-radio-relay`, later `pitimer`, `picontrol-mcp`, `saarnavideo`, `sissi`. Each lists only the resources and scopes it needs, so one leaked secret reaches one job.
3. **Service tokens carry rights from `scope` only; people's tokens carry rights from `groups` only** (as pigateway does today). A token without user claims is a service token. A service token is refused on any route that has no explicit scope rule, and never gets `admin` or setup routes.
4. **No scope exists for sound.** Nothing in Pisound, Soundweb, mixer levels, mutes, routing or the PA is reachable with a service scope. Sound changes stay behind Juha's confirmation rule and the LAN.
5. **Cameras, ATEM, AMX and device configuration are not exposed to service tokens from outside either.** The relay and Canva listeners already refuse them for people; service tokens get no wider door.
6. **Short token, long-lived plan B.** Callers cache a token to about 80 % of its life, mint with jitter, and keep working through a short Tunnus outage on the cached token. A longer outage ends the job that needed a token, never a local Pi function.

### 3.2 Resources and scopes (proposal)

Audience (resource URI) per receiving service, and coarse scopes. Fine-grained limits (which stream, which feed) are a per-client allow-list on the receiving side, because Tunnus scopes are a fixed list.

| Resource (`aud`) | Scope | Allows | Receiving side |
|---|---|---|---|
| `<relay host>` API | `relay:lifecycle` | Start, stop, query the radio lifecycle and status | relay, stream allow-list per `client_id` |
| | `relay:captions:write` | `POST /api/v1/captions` | relay |
| | `stt:use`, `stt:read` | As built (transcription) | relay |
| `pigateway` | `events:read` | The fixed SSE type set the relay already pulls (transcript, rundown, translation, graphic), read only | pigateway main API, route allow-list |
| `piprogram` | `publish:read` | `GET /api/v1/pipgm/publish` | piprogram |
| | `publish:write` | `PUT /api/v1/pipgm/publish`, per feed switches | piprogram, feed allow-list per `client_id` |
| `pigateway` (Canva listener) | `canva:read` | Read status, saved action lists | pigateway, only if a VPS-side health check needs it |

Not proposed: any service scope for `canva:write`, `canva:operate`, `canva:admin`, picontrol operate routes or `admin`. Those are people's rights.

### 3.3 Clients (records live with Tunnus, secrets in the Pi env or deploy secrets)

| Client | Runs on | Allowed resources and scopes |
|---|---|---|
| `pigateway` | Pi | relay: `relay:lifecycle`, `relay:captions:write`; piprogram: `publish:read`, `publish:write` |
| `web-radio-relay` | VPS | pigateway: `events:read` |
| `pitimer` (later) | Pi | piprogram: `publish:write` (switch the feeds before a service); relay: `relay:lifecycle` |
| `picontrol-mcp` (later) | Pi | piprogram: `publish:read` first; writes only when its permission model maps to scopes |
| `saarnavideo`, `sissi` | VPS | relay: `stt:use`, as built |

### 3.4 Where each hop gets verified

- **Pi to VPS (3, 5):** the relay already ships a Tunnus verifier for `stt:*`. It learns `relay:lifecycle` and `relay:captions:write`, and a `client_id` to stream allow-list. Its own scoped relay tokens stay for the browser-less uses that cannot mint (section 3.5).
- **VPS to Pi (4):** pigateway's main API gets a service-token path next to its Tunnus user path (`src/auth/tunnus.ts` already does RS256, JWKS cache with an optional file copy, `iss`, `exp`/`nbf` with 30 s leeway, `aud`). The relay's pull is a read of a fixed event set through the tunnel; the route is allow-listed to `events:read`, so the pulled stream cannot carry control writes any more.
- **pigateway to piprogram (7):** piprogram verifies the token itself, so a Pi without pigateway still accepts a direct, correctly scoped caller. Its API key stays as a LAN fallback (see migration).
- **People (1, 2):** unchanged. Rolling `PIGATEWAY_CANVA_TUNNEL_API_KEY_FALLBACK=false` is the end of the people plan, not of this one.

### 3.5 Media publish (6) stays relay-issued for now

RTMP publish carries the credential in the URL once, at connect. A 10-minute Tunnus JWT is both too short for a publisher that reconnects by itself and long for a URL. Recommendation: keep the relay's own `stream:<name>:publish` token (long lived, revocable in the relay, checked by the MediaMTX hook) for media, and use Tunnus tokens for the control API only. A later option is a small wrapper that mints a Tunnus token for each (re)connect and the hook verifying it; it earns its place only if a field app or a second publisher needs it.

### 3.6 Tunnel guardian (interpretation, please confirm)

The relay already sits at the VPS end of the tunnel and knows when the Pi stops talking. As the guardian it would: (a) keep a liveness heartbeat for the Pi side (the Pi registers or heartbeats in Tunnus discovery, and consumers use `fresh=`), (b) say "unavailable" with a clear message to callers instead of a hung upstream, and (c) never hold a token that opens control writes on the Pi (point 4 in the inventory). It does **not** become an authorizing proxy for the Canva and picontrol listeners, because those verify people at the Pi. See open question 2.

## 4. Migration without breaking live services

Principles: one hop at a time, never during a service or broadcast, every step reversible by an environment flip, the old key accepted until the new path has run through two Sundays.

| Step | What | Reversible by |
|---|---|---|
| P0 | Tunnus: deploy 0.13 with D1 scopes and the client records. Deploy project work, secrets in sops or the Pi env. Check `grant_types_supported` and normal sign-in. | Do not register the clients |
| P1 | Code only, off by default: pigateway service-token path and token source, relay scopes and allow-lists, piprogram verifier. Tests with a fake issuer. | Not enabled |
| P2 | **Shadow:** callers mint tokens and send them **and** the old key (`Authorization: Bearer <token>`, `X-Api-Key: <key>`). The receiver accepts either, logs `auth=tunnus-service` or `auth=key` and a warning for key-only calls. Start with one hop: relay pulling pigateway events (4), because the relay is on the VPS and mints without the Pi's internet. | Stop sending the token |
| P3 | **Switch:** callers send only the token (with `..._FALLBACK_KEY=true` so a mint failure falls back to the key). Order: 4, then 3 and 5, then 7. | Set the fallback or revert the caller env |
| P4 | **Enforce:** after two clean Sundays per hop, the receiver stops accepting the key on that route (`..._API_KEY_FALLBACK=false`). Rotate the old key and keep one documented break-glass key per receiver, disabled by default. | Flip the receiver flag back, key still valid until rotated |
| P5 | Cleanup: remove the admin-token use on the Pi, tighten SSH users per forward (the STT tunnel doc already says never to reuse the Canva and picontrol tunnel user), update the docs and the openapi security schemes. | n/a |

Safety checks for every step: pigateway restarts leave the AMX link on 6600 intact (restart it if a thread stopped it); picontrol PIN keeps working on the relay and LAN listeners; the Pi apps are tested once with pigateway stopped; no step makes a caption, media or timer path wait on Tunnus (a failed mint uses the cached token, then the fallback, then fails only the control call). The captions pipeline (Pi to relay, YouTube delay settings) is not touched.

Evidence to collect before enforcing: per route, the share of requests by `auth` type over two Sundays, zero key-only calls from the migrated caller, token mint failures per day, and the longest Tunnus outage the cache covered.

## 5. Dependencies and work items

- **D1 (Tunnus):** extend the fixed service-scope list with the scopes in 3.2, and let a service client carry them. Small change next to `src/oidc/serviceScopes.js`; its own PR there.
- **D2 (Tunnus deploy):** deploy 0.13+, create the clients, put secrets in the Pi env and deploy secrets. Not done from this project.
- **W1 pigateway:** service-token verification for the main API (`events:read`), a `createServiceTokenSource` client for the relay and piprogram calls, rights from `scope` for service tokens, logging by `client_id`, `PIGATEWAY_SERVICE_TOKEN_FALLBACK_KEY`.
- **W2 web-radio-relay:** `relay:lifecycle`, `relay:captions:write`, `client_id` to stream allow-list, a token source for the events pull (`GATEWAY_TOKEN` becomes a minted token).
- **W3 piprogram:** a verifier for `publish:read` and `publish:write` with a per-client feed allow-list; the key stays as the LAN path.
- **W4 docs:** each repo's auth section, openapi `securitySchemes`, the keskuskirkko runbook for secrets and rotation.

## 6. Risks

- **Clock skew:** verification allows 30 s. The Pi and the VPS need NTP; a drifting Pi would reject good tokens.
- **Tunnus outage:** callers on the Pi need to reach the issuer to mint. The verifier keeps its JWKS (optionally in a file), but minting does not work offline. Mitigation is the cache and the fallback key until P4.
- **JWKS rotation** between the Pi's cached keys and Tunnus: one refetch on unknown `kid` is built; the file cache covers a restart without internet.
- **A scope grows quietly:** scopes are reviewed with the client record; no wildcard, no `admin`, no sound.
- **Unverified:** all of this is read from code and docs. Nothing was run against a real Tunnus, the real tunnel or the Pi.

## 7. Open questions for Juha

1. Are the coarse scopes in 3.2 right, or do you want per-stream and per-feed limits in Tunnus itself (more scopes, more records)?
2. "Tunnel guardian": does 3.6 match what you meant, or should the relay also gate the Canva and picontrol listeners at the VPS edge?
3. Media publish: keep relay-issued publish tokens (recommended), or mint from Tunnus on each connect?
4. One client per Pi app (recommended, least privilege) or one `pigateway` client that fronts every downstream call?
5. After P4, may a documented break-glass key stay per receiver (recommended), or should the key paths be removed entirely?
6. Is it acceptable that pigateway's calls to the relay and piprogram need Tunnus reachable from the Pi to mint, with the key fallback until P4?
7. Timing: after the next Sunday, with the Tunnus deploy project doing P0 first?
