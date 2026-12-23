# Access levels: shared contract for the pi apps

Status: contract, 2026-12-23. Enforcement is off by default in every app. An app turns it on with its own env flag (section 5). Nothing changes on the Pi before the service of 27.12 is over.

## 1. Levels

Five levels, each includes the ones below it:

    admin > setup > operate > content-creation > view

| Level | Meaning | Examples |
|---|---|---|
| view | read only | status, lists, state |
| content-creation | makes or edits content, nothing goes live | playlists, templates, drafts, uploads |
| operate | live, reversible actions | cut, start, stop, next, fire, sound during services |
| setup | lasting configuration and deletes | config, deletes, device setup |
| admin | security, keys, personal data | keys, OAuth, contact data, rights |

Existing names map onto these: `*:read` is view, `write` is content-creation, `operate` is operate, `admin` is admin, and route flag `setup: true` is setup. Tunnus groups keep their names. Presets `@viewer`, `@content`, `@operator`, `@admin` stay as aliases; `@setup` is new.

## 2. Passing the level

- Human or agent on the LAN: Tunnus Bearer token. The app verifies it against the Tunnus issuer and reads the level from the person's groups (existing pigateway code path).
- Machine-to-machine (app-to-app and the operator PC): a static key bound to exactly one level by the target's env. Name: `<APP>_KEY_<LEVEL>` (e.g. `PITUBE_KEY_OPERATE`). A caller that needs two levels holds two keys. A key never has more than one level.
- When pigateway acts for a user, it forwards the user's Tunnus Bearer unchanged. It does not use its own key to act for a user. It uses a level-bound key only for its own system actions (for example scheduled pipeline steps).
- Timers (pitimer): each stored timer records its owner and a level no higher than the owner's. At run time pitimer calls the app with the key for that stored level, never with the owner's expired login.

## 3. Checks

- Every route declares its level next to the route (or in OpenAPI `x-access-level`). The CLI and pigateway's listener rules read the same source.
- No token: 401. Token with too low a level: 403.
- A state-changing route with no declared level is treated as admin (fail closed). GET routes with no declared level are view.
- A token of a higher level passes every lower level's routes.

## 4. Sound

Sound is not a level. Any pisound command that changes the sound system keeps the confirmations from the sound rule, at every level:
- Saving a timer with any pisound command takes two confirmations.
- PA (Sali) changes take two confirmations with the exact change restated.
- pisound's own write gate and PA gate still apply at run time.

## 5. Enforcement flag

Each app has one flag: `<APP>_ACCESS_ENFORCE`.
- `off` (default): no check. Requests are served as today.
- `log`: the check runs and logs every request it would refuse, but still serves it.
- `on`: refuse with 401 or 403.

Rollout per app: `off` -> callers send keys and Tunnus tokens -> `log` until the log is empty of real callers -> `on`.

## 6. Ownership

- The class of each route is decided in each app's own repo, next to the route. The table in the project plan is the first proposal, not the source.
- Deploy: the Pi deploys from main. Tunnus code may change in its own repo; its deployment belongs to another project.
