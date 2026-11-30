# Plan: Tunnus service tokens for unattended jobs (pitimer first)

Status: PLAN, 2026-11-30. Nothing built, nothing deployed. Planning only.

> **Currently unnecessary (Juha, 2026-11-30).** The Pi system is not expected to use this. Even Pi-to-STT is on the same LAN (operator PC), so the existing auditor API key is enough. Kept as a parked reference for the day an unattended job crosses to the VPS or a Hetzner machine.

Context: Tunnus now has an OAuth `client_credentials` grant for service clients (tunnus PR #40, `docs/deployment.md` "Service clients", `src/client/serviceToken.js`, `src/client/verifyToken.js`), and discovery entries can say `auth: { type: 'oidc', resource, scope, grant: 'client_credentials' }` (web-radio-relay PR #14). The question here: should unattended jobs, mainly pitimer's Sunday timer, use those tokens?

## 1. Short answer

**No, not for anything that stays on the Pi.** Service tokens earn their place only when an unattended call **leaves the Pi trust boundary** (to the VPS, to a Tunnus-discoverable service such as the `stt` relay, or to a Hetzner/fffleet machine). Today pitimer makes no such call, so the least-effort recommendation for pitimer is: **change nothing now**, and write down the pattern in section 5 so the first off-Pi step can adopt it in about a day of work.

## 2. What pitimer does today (verified in the code)

- `pitimer` (Pi `:3403`) runs timer steps as shell commands (`defaultExecutor`, `src/runner.ts`) with `PIGATEWAY_URL`, `PINOTIFY_URL`, `PITUBE_URL`, `PITALLY_URL`, `PIPROGRAM_URL` defaulted to `127.0.0.1`. The Sunday YouTube caption/broadcast timer is a script that calls the `pitube` CLI/API, which edits the already-scheduled broadcast.
- Every target is on the same Pi, over loopback. The existing guard is a static key per service from the Pi env: pitimer's own mutating API (`PITIMER_API_KEY`), `PITUBE_API_KEY` (pitube checks it on non-GET requests), pigateway's key. The CLIs read `PITUBE_API_KEY` / `PITIMER_API_KEY` from the environment.
- The secrets that matter (YouTube OAuth refresh token, stream keys) stay inside `pitube` and `pigateway`; pitimer never holds them.

## 3. Do LAN-local calls need tokens?

Judged honestly, no:

| Call | Where it runs | Needs a Tunnus token? | Why |
|---|---|---|---|
| pitimer -> pitube / pigateway / pinotify / piprogram | Pi loopback | No | One host, one OS user, one env file. A token adds a Tunnus dependency to a path that must work with the VPS or internet down (Sunday service). Existing static keys already cover "someone else on the LAN". |
| pitimer -> device CLIs over the LAN (picam, pimatrix) | Pi to LAN | No | LAN devices cannot verify JWTs, and the risk is network placement, not identity. |
| pitimer API called by a person (picontrol, MCP) | LAN or VPS relay | No, user sign-in | Tied to a person; the picontrol PIN and Tunnus user sign-in already cover it. |
| A timer step calling a service on the VPS (Sissi, relay) | Pi to VPS | **Yes** | Crosses the boundary; needs a revocable, scoped identity that is not a shared key. |
| A timer step calling the `stt` capability or a Hetzner burst worker | Pi to internet | **Yes** | Same, and discovery already advertises the `client_credentials` requirement. |
| Hetzner burst machines calling back into fffleet | Internet | **Yes** (or mTLS) | Covered in the fffleet plan, not here. |

Rule of thumb: **token when the call crosses a network the church does not control, or targets a Tunnus-discoverable service; static key or nothing when it stays on the Pi.** A dependency on Tunnus must never sit on the critical path of an on-Pi call.

Offline behaviour matters for the cross-boundary case: a token request that fails must make the step fail like any other failed command (pitimer already has `onFailure`, `--on-timeout`, and notifications), never hang. Tokens last 10 minutes and are cached, so a service at 10:00 that fetches at 09:55 survives a short Tunnus outage.

## 4. Recommended effort

1. **Now (0 work):** keep static keys for on-Pi calls. Confirm `PITUBE_API_KEY` and `PITIMER_API_KEY` are set in the Pi env (they are optional in code: unset means open writes; worth a check on the Pi by someone with access, not done here).
2. **When the first off-Pi timer step appears (about 1 day):** add the helper in section 5. No change to the pitimer scheduler or DSL.
3. **Later, only if several apps need it:** a `http` step type in the pitimer DSL with built-in token handling. Not worth it for one or two steps.

## 5. Pattern for the first off-Pi step

**Identity.** One Tunnus service client per *unattended actor*, not per app instance: `pitimer-kirkonpi`.
- `grant_types: ["client_credentials"]`, `token_endpoint_auth_method: client_secret_basic`.
- `scope`: only what that actor needs, e.g. `stt:use`. Never `stt:admin`.
- `allowed_resources`: the exact resource URIs it may call. A request for another resource is refused (`invalid_target`).
- Secret lives only in the Pi env file (`PITIMER_TUNNUS_CLIENT_SECRET`), generated in Tunnus, never in a timer script, the pitimer store, the repo or a project file. The client record goes in the Tunnus client list (private deploy config), the same way as the other clients.

**Fetching.** A tiny helper, not a pitimer change: a script `tunnus-token` (Node ESM, uses `createServiceTokenSource` from `src/client/serviceToken.js` vendored or from `@tunnus/client` once it is on npm) that takes `--resource <uri> --scope <scope>` (or `--type stt` to read both from the discovery catalog) and prints only the bearer token to stdout. Timer scripts then do:

```
curl -fsS -H "Authorization: Bearer $(tunnus-token --type stt)" "$STT_URL/jobs" ...
```

- Cache across invocations in a 0600 file under the pitimer state dir (each step is a fresh process, so the in-memory cache of `createServiceTokenSource` alone does not help). Renew 60 s before expiry.
- Exit non-zero with a short message on failure; never print the secret or the token in errors.
- pitimer step output is stored in run logs, so **tokens must not be echoed**. Use `$(...)` inline, never `echo`, and keep `set +x`. If pitimer later gets a `http` step, redact `Authorization` in its log entries.

**Verifying (resource side).** Not pitimer's job. The VPS service uses `createTokenVerifier` (JWKS from `<issuer>/jwks`, issuer, audience, required scope). The `stt` relay already does this per web-radio-relay PR #14.

**Revocation.** Short lifetime (10 min) plus disabling or rotating the one client. No per-run revocation; acceptable for a parish.

## 6. Other scheduled callers (same rule, not planned in detail here)

Individual plans for these are separate requests. Using the table in section 3:
- Saarnavideo batch transcription and Sissi: Hetzner or relay are off-network, so yes, one client each.
- Pi to VPS relays (pigateway Canva/picontrol, piprogram publish): tunnel trust today; yes when next touched.
- fffleet and burst workers, SiPSi, notify-core: yes only if they leave the LAN.

## 7. Risks and things to keep honest

- **Everything here is unverified against a real Tunnus deployment.** The grant is merged but, per `docs/stt-deploy-handoff.md`, client records and deploy are still deploy work.
- Adding a hard Tunnus dependency to Sunday-critical steps is the main risk; keep on-Pi calls token-free and make cross-boundary steps optional (`--on-timeout continue` or an `onFailure` notification).
- Clock skew: JWT expiry checks need the Pi clock in sync (NTP); the Pi already needs that for scheduling.
- Do not reuse the user sign-in client for jobs, and do not give a service client any `groups` or person-level scope; service scopes are never issued to people by design.

## 8. Open questions for Juha

1. Is there any pitimer step you want on the VPS or a Hetzner machine in the near term (for example nightly transcription submit, Sissi refresh)? If not, this plan stays parked after step 1.
2. Should the `tunnus-token` helper live in `tunnus` (next to `serviceToken.js`, as a `bin/`), or in `piecosystem/tools`? Recommendation: `tunnus`, since other repos will want it.
3. Are `PITUBE_API_KEY` and `PITIMER_API_KEY` actually set on the Pi? Someone with Pi access should check; this thread did not touch the Pi.
4. One service client per actor (`pitimer-kirkonpi`) as proposed, or one shared "kirkonpi-jobs" client for all unattended Pi callers? Recommendation: per actor, because revocation then affects one thing.
