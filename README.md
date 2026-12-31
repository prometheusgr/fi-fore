# fi-fore

**Your money plan for tomorrow, checked against today.**

Needs, wants, savings: your 50/30/20 split, on the plan and the actuals.

fi-fore is the only app that reconciles every transaction to a forward plan, with your 50/30/20 ratio on both the plan and the actuals. It runs on your machine. It is free.

1. **Catch the unplanned charge while there's time to fix it.** Each day, see which charges you planned and whether the months ahead still balance. Every transaction is matched to the plan, and once a week the Forward check keeps the plan true.
2. **Know if the vacation fits before you book it.** Your needs, wants and savings split (50/30/20), on the months ahead as well as this one: the one-screen answer to "am I okay?".
3. **Your machine, your database, free forever.** On desktop and self-host nobody at fi-fore can read your money: no account, no usage telemetry, no AI vendor in the path.
4. **If you want, we'll back it up or run it for you.** Hosted is not shipped yet.

## Privacy

Two questions: who can read your money, and for how long. The tiers (desktop and self-host "can't read it", hosted "not built to read it") say who can. In the app, Setup › **What leaves this machine** lists every destination fi-fore can contact.

<!-- Open (#1457): one sample-household screenshot, once a sample household can be captured. -->

Built with Electron + Express + HTMX + TypeScript. Open source under AGPL-3.0-only ([LICENSE](LICENSE)). The license covers the code, not the fi-fore name or mark.

## Ask us

Request a feature or report a problem: [alex@fi-fore.com](mailto:alex@fi-fore.com). fi-fore doesn't watch what you do, so what you ask for helps decide what we work on next. The same link is in the app under Setup › App › About and, on desktop, the Help menu; it fills in the app version and your system, nothing from your household. Cloudflare Email Routing carries the mail.

## Prerequisites

- Node.js 22+ and npm installed
- better-sqlite3 (bundled with dependencies; its prebuilt N-API binary loads under both Node and Electron, so `npm install` needs no compiler or rebuild)

## Quick Setup

1. **Install dependencies:**
   ```powershell
   npm install
   ```

## First run

A new install opens on the start page (`/first-run`), which explains fi-fore
before it asks for anything: **Explore the sample** opens a made-up household in
one click, then come the weekly loop (charges come in, make a plan from the
ones that repeat, check in, see ahead), what 50/30/20 means, a few things good to know, and the two ways to bring
in your own data. The same page is always at Setup › App › **How fi-fore works**
(`/api/how-it-works`) and in About; opening it changes nothing. A household already
past first run when it updates to this version sees the page once, at launch, with
**Go to Home** at both ends (`how_it_works_seen` in `user_preferences`).

- **Link with SimpleFIN** opens **Connect your bank** (`/first-run/connect`):
  paste a SimpleFIN setup token, **Connect**, **Link accounts and sync**, and the
  household's own 50/30/20 ratio appears with how many transactions synced.
- **Import a CSV** (`/first-run/csv`) drops a file in, shows the same ratio and
  needs no account or forecast first.
- **Keep your plan in a spreadsheet? Import it** opens the plan import (see
  [Import a plan from a spreadsheet](#import-a-plan-from-a-spreadsheet)) and leads
  on to **Connect your bank next**.
- **Skip for now** marks first run done and opens Home, whose Getting Started card
  offers **Connect your bank** and **Add your plan**.

After either import, **Plan from your charges** opens Check-in's Needs review on
the newest month with charges: pick one that repeats, such as rent or pay, then
**Other › Create plan item**. **Add your plan** on Home opens the same place once
there are charges.

A token already used resumes at **Link your accounts** instead of the start page.
First run ends once the household holds a transaction.

A new household starts with starter income and spending categories, each in a
bucket fi-fore picked, so the ratio means something from the first import.

## Bank sync (SimpleFIN)

fi-fore can pull transactions straight from your bank through
[SimpleFIN Bridge](https://bridge.simplefin.org/) instead of CSV files.
SimpleFIN is a separate service: your household signs up and pays it directly
(about $15/yr). fi-fore never sees your bank password.

1. At SimpleFIN Bridge, connect your bank and create a **setup token**
   ([Get a token](https://bridge.simplefin.org/)).
2. In fi-fore, open **Import** (Check-in › Import), choose **Connect SimpleFIN**,
   paste the token and click **Connect**. The first time Import opens (no
   SimpleFIN, no accounts) it offers a file, SimpleFIN and a bank's site alike,
   none leading, and says in one line what SimpleFIN is. A token works once; fi-fore saves the access it grants right
   away, so leaving before the next step doesn't waste it.
3. Each SimpleFIN account is preset to **New account** and gets its own
   fi-fore account, so a household with no accounts yet can click through.
   A **New account** takes SimpleFIN's name, and its type starts as Credit for
   a negative balance, Cash otherwise. It goes under a bank named for the
   institution, and the first sync pulls
   all the history SimpleFIN offers, up to the last 180 days (how far back that
   goes depends on the bank). fi-fore asks in 45-day requests, the range
   SimpleFIN recommends, and a first sync makes at most four. An account whose name matches exactly one fi-fore
   account is preselected instead and marked "suggested". There is no date to
   set: each sync works out where the bank's history starts from the rows
   stored at that moment. A bank row posted on or before the account's last
   CSV day is one the CSV already holds, so it isn't imported; a purchase made
   before that day but posted after it is skipped when a CSV row on the same
   day, merchant and amount holds it (descriptions match as on CSV import). A CSV imported later moves the
   boundary on the next sync, and a row you add by hand after linking doesn't.
   Pick an account yourself, or **Skip** a row, if it belongs to one fi-fore
   already has. A first sync stays small on purpose; after it, each
   sync also fetches up to four older 45-day windows (three syncs a day stay
   well under SimpleFIN Bridge's ~24 requests a day), so history deepens with each sync until the bank
   has no more: two empty windows in a row. The row then reads
   `History complete · earliest Mar 2025 · Older? Import a CSV`. History below
   a CSV is yours: an account whose CSV reaches the synced days isn't
   backfilled, and backfill stops at a CSV you imported below the synced rows. Each
   account row on SimpleFIN connection and Accounts shows how far back it goes
   (`History: Mar 2026 → today`), and **Add older history** opens the CSV
   import with that account set and the range to download. Rows older than the
   account's earliest stored row, backfilled or from a CSV, import as history:
   they never enter Needs Review or the check-in counts, and "last reconciled"
   doesn't move. Later syncs only fetch the last month or so. A name that's blank or already taken
   stops the whole save, so nothing is created until every row is valid.
4. Click **Link accounts and sync** for the first sync. From then on Import's
   step 1 holds **Sync with SimpleFIN** with when SimpleFIN last synced, and
   **Sync now** leads the page, **Choose file** stepping back (#2475): with SimpleFIN
   connected, syncing is the routine refresh and the sidebar's Sync now lands here.
   Connected with nothing synced yet, it names the accounts SimpleFIN will bring and
   when the first sync runs; with no account linked, **Choose file** leads and Manage
   accounts picks what SimpleFIN brings. **Sync now** there syncs every
   linked account whenever you click it, and beside it fi-fore says how often
   it asked SimpleFIN in the last 24 hours (`fi-fore asked SimpleFIN 6 times
   in the last 24 hours. SimpleFIN expects 24 or fewer.`). SimpleFIN offers no
   way to read its count, so fi-fore keeps its own, of every request it sends
   on your token. Sync now is disabled only at 24 requests, or for a day after
   SimpleFIN sent a warning, because past that SimpleFIN disables the token and
   you'd have to reconnect; the line says so and when Sync now opens again.
   A sync's older-history windows shrink to fit under 24. The sync when the
   desktop app opens still runs at most once every 8 hours (SimpleFIN itself
   refreshes each account about once a day), counted from the newest attempt,
   so an account that keeps failing isn't retried on every launch. The summary says how many
   transactions came in and how many your category rules categorized, and
   **Review and reconcile** opens the transactions that need review. When a
   synced row matches a CSV row on the same account, day, description and
   amount, the summary also says how many do and links to them, so you can
   check a purchase that may have come in twice. Those rows are never merged or
   dropped: two identical purchases on one day are two purchases. **Last
   Synced** shows the age of the last success, or **Failed** with the age of the
   last attempt when a sync has never succeeded.

**Add account** on Import and on Accounts offers SimpleFIN first: **Connect
with SimpleFIN** opens the token step above, or, once a bank is connected,
**Link a SimpleFIN account** opens SimpleFIN connection on the account mapping, so
an account you added at SimpleFIN Bridge can be linked. **Add manually** is
for a bank SimpleFIN doesn't reach: it opens the Create Account dialog
(from Import, on Accounts, then **Continue import** for its CSV). A connect
that fails on Import offers the same manual add with its error. An account
name that differs from an existing one only in case or surrounding spaces is
refused.

The desktop app also syncs once in the background when it opens, behind the
window, if the last attempt is a day old. A failure there is dropped; the Check-in
strip says so (see [Weekly check-in](#weekly-check-in)). Self-host and the
web app don't run a launch sync.

Each sync also keeps the balance your bank reports, and **Accounts** and **Bank
connections** check it against fi-fore's: **Matches your bank**, or **Bank
balance is $40.00 lower than fi-fore's**, or **$120.00 higher** (on Accounts the
row's tag: **Bank says $800.00 · $40.00 less**, with **Check**), each with a
hint that a transaction may be double-counted or missing (a hint, not a
diagnosis: an unrecorded transfer opens the same gap). A cent of difference
still matches. SimpleFIN dates a balance to the moment it became what it is and fi-fore keeps rows by day, so a row dated on the bank's day but imported after that balance was recorded isn't held against it until the next sync. A balance dated before the sync that fetched it, or not
refreshed for two days, says **Bank balance as of 3 days ago**, so an old
match isn't read as a fresh one. Unlinking an account forgets its bank
balances. An
account with no statement balance has no starting balance to count from, so
fi-fore backs one out of the bank's first report (the bank's balance minus
what has been imported) and says so on that first check; later syncs are held
against it, which is what makes a missing or doubled transaction show. Older
history a later sync backfills, or a CSV import adds, was already in that first balance, so it moves
the starting balance, not the account's: the account still reads the bank's
figure (#1971, #1989). A charge still pending at that first report was
already backed out with the pending total, so an imported row of the same sign
dated in the 30 days through the report moves the account instead, up to what
the bank still calls pending, until 30 days after the report (#2082). Until the
next sync clears that pending, Check-in › Cash can show it as a gap. If a statement balance holds the account while that history lands, or
the write fails, the next sync moves the starting balance (#1991). A sync, a
backfill and a CSV import take their turn per household, so none settles or sets the
starting balance while another's rows are still landing (#2083). The
bank's balance is evidence only for cash and card accounts: it never changes the balance fi-fore
calculates, which still drives net worth and the forecast. It lives in its own
table (`bank_balance_snapshots`), one row per account per bank date.

An investment account is the exception (#2420). Buying shares inside it and
every price change after that arrive as no transaction, so the bank's figure is
its value: its latest balance (less pending), plus rows posted after that day.
What the bank's value adds beyond the rows is a market change, never income or
spending, so no bucket counts it. Month by month it lands in the month of each
balance, so net worth over time moves when the market did. Its balance check
always matches, since the value is the bank's. A statement balance on the
account still anchors it instead. Accounts lists each position the bank reports
under the account's name (symbol, name, shares, value), refreshed each sync; a
position with no shares left is hidden. No gain or loss is shown: SimpleFIN
Bridge sends a zero cost basis for E*TRADE. Positions live in
`investment_holdings`.

When one bank login fails at SimpleFIN (it needs you to sign in again, say),
only that bank's accounts show the error; accounts at your other banks keep
syncing. Every SimpleFIN problem says what SimpleFIN reported and links to where
it's fixed (#2475), once each, on Import's **Sync with SimpleFIN**. On **SimpleFIN
connection**, and on Import after a sync, a sign-in or an account's error shows on the
account's row and the list above keeps what every account shares:

| Problem | Says | Link |
| --- | --- | --- |
| A login needs signing in again | `SimpleFIN can't reach <bank>. Sign in again at SimpleFIN Bridge.` | **Reconnect at SimpleFIN Bridge** (the login's SimpleFIN page, else the bank's https site, else Bridge) |
| fi-fore's access is revoked, or no token can be read | `SimpleFIN no longer accepts fi-fore's access.` | **Get a new setup token at SimpleFIN Bridge**, then **Paste it in SimpleFIN connection**, whose token form replaces the token and keeps the links |
| The Bridge subscription needs paying | `SimpleFIN Bridge says the subscription needs paying.` | **Open SimpleFIN Bridge** |
| The whole sync failed: SimpleFIN unreachable, erroring, or something unexpected | `SimpleFIN sync failed: <message>`, once for all accounts | None: the message says to try again, and **Sync now** is beside it |
| Any other account error | SimpleFIN's message, whole, after the bank and account | **Open at SimpleFIN Bridge** for that login |
| A sync returned SimpleFIN accounts no link holds and no saved mapping showed | `2 SimpleFIN accounts aren't linked to an account here.` | **Link them** (Manage accounts) |

Links to SimpleFIN Bridge are plain links that open in a new tab; fi-fore makes no
call of its own to show them. Unlinked accounts are remembered in `user_preferences`
(`simplefin_reviewed_accounts`, `simplefin_unlinked_accounts`); a household linked
before this takes its first sync's list as seen. Home's Needs you, the account card
and Check-in › Cash say `Needs a new SimpleFIN sign-in` with **Reconnect SimpleFIN**. Sign in
at Bridge, then **Sync now** clears it. The sample household shows SimpleFIN connected,
as its sidebar does (#2456), but has no token: Sync now is turned off, Manage accounts and
Disconnect are hidden, and the server answers 409 to any change to its SimpleFIN links.
While a bank needs a re-login, **Sync now** stays enabled even inside the 8-hour
window, so you never wait after signing in. The launch sync still waits.

Import's **Manage accounts** reopens step 3 in place; **SimpleFIN connection**
goes to **Setup › SimpleFIN connection**, where managing a connection lives: **Sync now**,
**Manage accounts** reopens step 3, **Unlink** stops syncing one account, and
**Disconnect** forgets the SimpleFIN access and every link (reconnecting needs a
new setup token). In step 3, each SimpleFIN error names the bank login or account it is
about, with its code, and **What SimpleFIN returned** lists every login with its accounts
(name and id), so a login whose accounts are missing shows as "No accounts returned".
On a server deployment, `FIFORE_SECRETS_KEY` must be set
before anyone can connect; see [Entry points](#entry-points).

## Getting transactions in

**Import** (`/api/import`) is one page with three ways in:

- **Sync with SimpleFIN** — fi-fore pulls transactions for you; see above. After a sync that brought rows, the same "N repeating charges aren't in your plan ›" link as after a file shows when the history holds any (#2158).
- **Download from your bank's site** — the built-in bank browser, desktop app only. Save each bank's login URL under **Setup › Bank Setup** and link an account to it (**Create account** on the bank's row does both in one click); until then the card names the missing step and links you there. The bank browser lists the three steps (log in, download your statement as CSV, confirm columns), labels each tab with its account, and imports a download straight into a one-account bank's account.
- **Import a CSV** — the upload form, folder import and saved column mappings. CSV is also the catch-up path: history older than SimpleFIN keeps comes from a CSV (**Add older history** on the account's row), and a sync never re-adds days a CSV already holds (see step 3 above). Rows older than an account's earliest stored row import as history and stay out of Needs Review; the preview marks them **History**. After a file import the result offers **Undo** for a few seconds: it removes the rows that import added, never rows it skipped as already stored, and keeps any row changed since (edited, categorized, reviewed, labeled, matched or paired by hand). A transfer the import paired by itself is unpaired. SimpleFIN syncs have no Undo.

The desktop app opens Import in its own window (Check-in › Import); in the browser it
replaces the Check-in page. The old `/api/bank-import` address redirects to the hub;
the CSV sub-flows keep their `/api/bank-import/*` URLs.

## Development

- **`npm run dev`**
  - Builds and launches Electron, then nodemon rebuilds and restarts it when `src/**/*.ts` changes
  - Opens Electron desktop window (not browser)

## Build & Run

- **`npm run build`** — Compile TypeScript to `dist/`
- **`npm start`** — Run fresh build and start Electron

### Entry points

Three entry points boot the same Express app, in deliberately different shapes:

| Command                    | Entry point            | Households | Auth           | Data directory         |
| -------------------------- | ---------------------- | ---------- | -------------- | ---------------------- |
| `npm start`                | `main.ts` (Electron)   | one        | none           | `data/` (dev), `<appData>/fi-fore/data` (installed; `%APPDATA%` on Windows) |
| `npm run server`           | `server-standalone.ts` | one        | none           | `TEST_DB_PATH`         |
| `npm run server:production`| `server-production.ts` | **many**   | session cookie | `FIFORE_DATA_DIR`      |

`npm start` is the desktop app. `npm run server` is a **Playwright test
harness** — one household out of one scratch database, no login — not a
deployment target.

`npm run server:production` is the real multi-household deployment target. It
sets `FIFORE_SERVER_MODE=true`, which opens the household registry, mounts the
login/session routes and the household-resolution middleware, and makes
per-request service resolution fail closed rather than falling back to the
desktop database.

It requires two environment variables and refuses to start without them:

```powershell
$env:FIFORE_SESSION_SECRET = node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
$env:FIFORE_DATA_DIR = "C:\srv\fi-fore-data"   # must be an absolute path
npm run server:production
```

- **`FIFORE_SESSION_SECRET`** — HMAC secret signing session cookies. No
  default: a guessable secret lets an attacker mint a cookie for any session.
- **`FIFORE_DATA_DIR`** — absolute path to this deployment's data directory,
  holding `registry.sqlite` and `households/<id>/transactions.sqlite`. No
  default, and relative paths are rejected: both would silently put household
  data wherever the process happened to start.

One more is optional to start but required for SimpleFIN bank sync:

- **`FIFORE_SECRETS_KEY`** — 64 hex characters (32 random bytes, generated the
  same way as the session secret). The AES-256-GCM key that encrypts each
  household's SimpleFIN token at rest. Without it, the server refuses to save a
  token. Keep it stable: changing it makes every saved token unreadable, and
  each household has to reconnect SimpleFIN.

Backup/restore is available in server mode, scoped to the requesting
household: `GET /api/backup/download` streams a backup, `POST /api/restore`
accepts an uploaded file. Restore takes effect immediately — no process
restart — and other households' connections are unaffected. The importer API
is still desktop-only and refuses in server mode.

### Running with Docker

The repo root `Dockerfile` builds and runs `server-production.ts` — the same
multi-household deployment target as `npm run server:production`, packaged
as a container. The household data directory is a mounted volume, never
baked into the image.

Generate the session secret **once** and reuse it on every subsequent run —
regenerating it on each `docker run`/restart invalidates every existing
session cookie and logs everyone out, since it's the HMAC key those cookies
are signed with:

```bash
docker build -t fi-fore .

node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
# copy the output — this is FIFORE_SESSION_SECRET below, store it somewhere
# durable (an env file, a secrets manager), not just in shell history

docker run -d \
  -e FIFORE_SESSION_SECRET=<the secret you generated above> \
  -v fi-fore-data:/data \
  -p 3000:3000 \
  fi-fore
```

- `FIFORE_DATA_DIR` defaults to `/data` in the image, matching the `VOLUME`
  declared in the Dockerfile — mount a named volume or bind mount there.
- `FIFORE_SESSION_SECRET` has no default (same reasoning as above); the
  container exits immediately with a usage message if it's unset.
- `PORT` defaults to `3000`; override with `-e PORT=...` and adjust the
  `-p` mapping to match.
- The container runs as the non-root `node` user. A fresh named volume (or
  an empty bind-mount target) is chowned to that user automatically on
  first use. A pre-existing volume or directory — restored from a backup,
  or created some other way — keeps whatever ownership it already had, and
  may need `chown`-ing to uid 1000 yourself if the container can't write to
  it.

### Running as a Home Assistant add-on

`homeassistant/fi-fore/` packages the same server as a Home Assistant
add-on. Add `https://github.com/prometheusgr/fi-fore` as a custom add-on
repository (Settings → Add-ons → Add-on Store → ⋮ → Repositories), then
install **fi-fore**. See
[homeassistant/fi-fore/DOCS.md](homeassistant/fi-fore/DOCS.md) for its
options. Differences from plain Docker:

- The session secret is optional: left blank, the add-on generates a random
  one on first start and keeps it in its data directory.
- Household data lives in the add-on's `/data`, which Home Assistant includes
  in its backups (the add-on is stopped briefly during a backup).
- It builds on the published `ghcr.io/prometheusgr/fi-fore` image at the
  version in its `config.json`.
- Home Assistant ingress (sidebar panel) is not supported yet. Use the add-on's
  **Open Web UI** link instead.

### First run, backups and upgrades (Docker and Home Assistant)

**First run.** A fresh server has no households. Open it in a browser
(`http://<host>:3000/`, or the add-on's **Open Web UI**): the login page sends
you straight to `/setup`, where you enter a household name, your name, an
email and a password. That creates the first household and its first member;
`/setup` answers 404 from then on. Sign in, then follow the app's first-run
screens.

**What to keep, and where it lives.** Everything is under the data directory
(`/data` in Docker and in the add-on): `registry.sqlite` (households and
sign-ins) and `households/<id>/transactions.sqlite` (one plain SQLite file
per household). Two secrets live outside it, in your own config:

- `FIFORE_SESSION_SECRET` (Docker). Losing it only signs everyone out. The
  add-on keeps its own in `/data/session_secret`.
- `FIFORE_SECRETS_KEY` (Docker, only if you use SimpleFIN). Keep a copy
  separate from your data backups: without it a restored database's saved
  SimpleFIN token is unreadable and the household reconnects SimpleFIN. Don't
  store it next to the backups it unlocks.

**Backups.** The server makes no automatic backups: the automatic backup on
close is a desktop feature. Back up on a schedule you set.

- *Per household, from the app:* Setup › App › **Backup & Restore** ›
  **Download Backup** saves a consistent copy of that household's database in
  your browser, with an optional passphrase (a passphrase-protected file is
  `.sqlite.enc`). It includes the
  household's data, not its sign-ins.
- *Whole server, from the host:* stop the container (`docker stop <name>`),
  copy the entire data directory or volume, start it again. The databases run
  in WAL mode, so copy the directory with the server stopped; a copy of a
  running server's `.sqlite` files alone can miss recent writes. The Home
  Assistant add-on does this for you: its `/data` is part of every Home
  Assistant backup that includes the add-on, taken with the add-on stopped.
- *Restore:* in the same screen, **Upload Backup to Restore** replaces that
  household's data (a restore file may be up to 100 MB). It takes effect
  immediately, other households are untouched. To bring a desktop backup into
  a new server, run `/setup` first, sign in, then restore.
- Keep at least one copy off the machine. A backup on the same disk doesn't
  survive that disk. Test a restore once.

**Upgrading.** Your data stays in the volume, so upgrading means running the
new version against the same data directory.

1. Download a backup from Backup & Restore (and copy the data directory if
   you can stop the server).
2. Docker: build the new version (`git pull`, `docker build -t fi-fore .`),
   then `docker stop` and `docker rm` the old container and `docker run` the
   new one with the **same** `-v` volume and the **same**
   `FIFORE_SESSION_SECRET` (and `FIFORE_SECRETS_KEY` if set). Home
   Assistant: install the update from the add-on's page.
3. Open the app. Database migrations run on their own, in order: the
   registry when the server starts, and each household's database the first
   time it is opened after the upgrade, so a household that nobody opens
   isn't migrated until someone does. Read the version's section in
   [CHANGELOG.md](CHANGELOG.md) first: it says when a version can't be undone.

**Going back.** There are no down-migrations. Once a newer version has
opened a household, an older version may refuse to start with that data, and
a backup made by a newer version is refused by an older one ("created with a
newer version of fi-fore"). To roll back, stop the server, put back the data
directory you copied before upgrading, and run the old version. A backup file
alone restores only into the same or a newer version.

**Privacy and security tradeoffs.** Self-hosting means "can't read it": no
fi-fore account, no telemetry, and nobody at fi-fore holds a copy of your
data. In return
you carry what a hosted service would: running it, patching it, backing it up
and protecting it.

- The server speaks plain HTTP and has no TLS of its own. On a trusted home
  network that is your call; anywhere else put a reverse proxy that
  terminates HTTPS in front of it. The session cookie is marked `Secure` only
  when the server itself sees an HTTPS request, so a proxy that forwards
  plain HTTP to it leaves the cookie without the flag; keep the leg between
  proxy and container on a private network.
- It listens on every interface unless you set `HOST` (for example
  `-e HOST=127.0.0.1` behind a proxy on the same machine). Don't publish the
  port to the internet directly.
- Sign-in is the only access control. Use a strong password for each member.
- Backups and the data directory hold your whole financial history in plain
  SQLite unless you set a backup passphrase: protect the disk they sit on.

## Distribution & Release

### Building Installers

Create platform-specific installers (compiles TypeScript first via `predist`):

```powershell
npm run dist
```

This generates installers in the `release/` directory:

- **Windows**: `fi-fore Setup 0.1.0.exe` (NSIS installer)
- **macOS**: `.dmg` file (when built on macOS)
- **Linux**: `.AppImage` file (when built on Linux). On Ubuntu 23.10+ the app aborts at launch until you install its AppArmor profile. Don't use `--no-sandbox`: it turns off the sandbox that confines the bank browser.

  ```sh
  sudo cp build/linux/fi-fore.apparmor /etc/apparmor.d/fi-fore
  sudo apparmor_parser -r /etc/apparmor.d/fi-fore
  ```

### Versioning

This project follows [Semantic Versioning](https://semver.org/) (SemVer) with the format **MAJOR.MINOR.PATCH**.

#### Version 0.x.y (Initial Development - Current Phase)

- Major version zero (0.y.z) is for initial development
- Anything may change at any time
- Public API should not be considered stable
- Use `-beta.n` suffix for beta releases: `0.1.0-beta.1`

#### Version 1.0.0+ (Stable Release)

- **MAJOR** (1.0.0 → 2.0.0): Breaking changes - incompatible API changes
- **MINOR** (1.0.0 → 1.1.0): New features - backwards compatible additions
- **PATCH** (1.0.0 → 1.0.1): Bug fixes - backwards compatible fixes

#### Pre-release Identifiers

Append with hyphen for pre-release versions:

- `-alpha.1`, `-alpha.2` — Early testing, unstable
- `-beta.1`, `-beta.2` — Feature complete, but bugs expected
- `-rc.1`, `-rc.2` — Release candidate, ready for release pending testing

**Precedence**: `1.0.0-alpha < 1.0.0-beta < 1.0.0-rc.1 < 1.0.0`

#### When to Release 1.0.0

Release version 1.0.0 when:

- The API is stable and well-defined
- The application is being used in production
- Breaking changes will be carefully managed going forward

## Testing

### Lint

- **`npm run lint`** — Lint the files this branch changed against `origin/main` (DoD step 5 gate)
- **`npm run lint:all`** — Lint the whole tree; must stay green (DoD step 5) and gates the release workflow

### Unit & Integration Tests (Mocha)

- **`npm test`** — Run all unit and integration tests
- **`npm run test:quick -- <test files>`** — Fast TDD loop: incremental build, then only the named files, stopping at the first failure

### E2E Tests (Playwright)

- **`npm run test:e2e`** — Run end-to-end tests (headless)
- **`npm run test:e2e:ui`** — Run tests with Playwright UI (interactive)
- **`npm run test:e2e:headed`** — Run tests with visible browser

**Note**: E2E tests start a fresh server on a clean copy of `test/fixtures/playwright_tests.sqlite` for every test, so no test sees rows another test left behind; no running app is needed. During development, run one spec (`npx playwright test test/e2e/thing.spec.ts`), narrow with `-g "name"`, or re-run failures with `--last-failed`.

**HTMX swaps**: htmx binds `hx-*` on swapped content only in its settle task, ~20ms after the swap lands, so a control used before that is inert — no request is sent. Wrap any action that swaps content in `withHtmxSwap(page, action)` and load the app shell with `gotoAndWaitForHtmxSettle(page, url)` (both in `test/e2e/helpers/htmx.ts`) instead of guessing with a timeout.

## Project Structure

```
fi-fore/
├── src/                    # TypeScript source code
│   ├── main.ts            # Electron main process
│   ├── preload.ts         # Electron preload script
│   ├── server.ts          # Express server setup
│   ├── routes/            # API endpoints
│   ├── services/          # Business logic layer
│   ├── repositories/      # Data access layer
│   ├── models/            # Data models & interfaces
│   ├── utils/             # Utility functions
│   └── views/             # HTML generation (HTMX)
├── public/                # Static assets
│   ├── index.html         # Main UI (HTMX-powered)
│   └── htmx.min.js        # HTMX library
├── data/                  # Database files
│   └── transactions.sqlite
├── test/                  # Test scripts
│   ├── fixtures/          # Test data files (CSV samples)
│   └── *_test.js          # Test scripts
├── scripts/               # Build, test and release scripts
└── dist/                  # Compiled TypeScript output
```

## Import a plan from a spreadsheet

Keep your forward plan in a spreadsheet today? **Forecast › Import from a spreadsheet** (`/api/forecasts/import`, also linked from first run) reads a sheet with a row per plan item or a column per month, shows every item it found with its frequency and bucket and every row it couldn't read, and adds them only when you accept, with Undo. Importing the same file twice adds nothing.

### Recurring items from your history

No plan yet? **Plan items › From your history** (`/api/forecasts?show=history`; the old `/api/forecasts/recurring` redirects there, and the import result links it when it finds any) reads the last 25 months of imported transactions for charges and deposits that repeat (#507). The rule is fixed and runs on your machine, no learning and no network: rows group by merchant (the description without trailing store or reference numbers), account and direction; every gap between them fits monthly (24 to 35 days), quarterly (85 to 96) or yearly (361 to 370); there are at least 3 (2 for yearly); every amount sits within 20% of the usual one; and the last one is no more than a cycle before the account's newest row. Transfer legs, card payments, credits on a card, anything named a transfer, uncategorized rows, and anything the plan already covers (a matched occurrence, a plan item that would match it, or a category budget over its category) are left out. Each item is a row on the page with how often it was seen; **Add** (with Undo) and, under ⋯, **Dismiss** (with Undo; a dismissed item is not offered again, even after a price change) work in place. The amount proposed is the middle of the last three. Twice-a-month and weekly charges are not read yet.

The same charges (outgoing only, dismissed ones left out) make a reading at the top of Check-in › Needs review in the current month (#1469): `6 recurring charges are unplanned, $94/month: Software 4, Storage 2.` The monthly total counts a quarterly charge as a third and a yearly one as a twelfth. Categories run largest first by money; past four, the three largest stay named and the rest fold into `other`. Each part links to its transactions (`/api/transactions?recurring=<category>`). Under $10 a month in all, the line stays away (`UNPLANNED_RECURRING_MIN_MONTHLY`).

### Savings goals

**Plan items › Savings goals** (`/api/forecasts/goals`, #2301) takes a name, an amount and a month, and states the amount a month that reaches it before anything is saved: the amount spread over every month from this one to the chosen one, rounded up to the cent. Saving adds one monthly plan item for that amount, in a category of your Savings bucket (Savings first), named for the goal and ending in the goal's month; it reconciles like any other plan item, and the forecast ratio counts it in Savings. The account the savings sit in is optional and only shown. Each goal shows **Saved so far** (the confirmed charges reconciled to its plan item, money taken back netted out), **Left**, the plan item's amount a month, and the month the plan item's pace reaches the amount (or that it ends first). A new amount or month restates the amount a month for what is left, from the next month without a reconciled contribution, and shows the change before **Update goal and plan item** saves it; the plan item keeps its start month, so its earlier months show the new amount too (#2327). A rename saves at once and keeps the plan item's category. **Delete** asks whether the plan item stays or goes. No category in the Savings bucket: the add button is disabled and says Budget Rules maps one.

## Best Practices & Usage

### Data Import

- **CSV Format**: Import bank statements in CSV format
- **Four short steps**: Import is one page with a step bar, **File → Accounts → Columns → Rows**. Choosing or dropping a file sends it at once (there is no Detect Columns button), and fi-fore skips every step it can answer itself, ticking it on the bar: a file whose layout one of your accounts already has goes straight from File to Rows. **Back** returns to the last step shown and keeps the file. Under 768px the bar shortens to "2 of 4 · Accounts". The Import window opens the same page. The other ways in sit under the drop zone: SimpleFIN, a bank's site in the bank browser (desktop), and **More ways** with a folder of files and **Import your plan**
- **Auto-detection**: Headers are automatically detected (date, amount, description, account, category). When the header names identify the date, description, and amount (or separate Debit and Credit) columns and the sample dates settle one format, Columns is skipped and its answer folds to one line on Rows ("Columns: Transaction Date (MM/DD/YYYY) · Description · Amount, saved for Rewards Card · **Change**"); otherwise the Columns step opens the editor. The layout is saved for the account (or the export, for multi-account files) once it is known, so the next file from that bank is recognized; a saved layout is used only while the new file has the same kind of money column (amount, or debit and credit) where the layout reads them, and detection never replaces a layout you saved. **Change** opens Columns again, with **Use auto-detected columns** and **Forget saved columns**. Bank login URLs are set on the account, not on the import pages
- **Rows**: The last step heads what importing adds ("6 new for Rewards Card, Dec 12–14"), says in a sentence what is left out and what needs a category, and puts **Import N** right under it. The file's line names the account with **Change**, which goes back to Accounts even when fi-fore answered it. The rows sit on the Transactions row, grouped New, Already here and Can't read, each naming its account and its category (or why it is left out); a **Show** row (All · New · Needs a category · Already here · Can't read, with counts) narrows them. A file whose rows are all already in fi-fore says "Nothing new in this file" with **Done**
- **Duplicates**: The file is taken as the full list of each account's transactions for each day. Rows that match on account, date, description and amount are compared by count, not just by whether one exists:
  - Two identical rows in one file (two −4.50 coffees on the same day) are two separate charges, and both are imported.
  - They are duplicates only when that account already has that many identical transactions on that day. Re-importing the same file adds nothing.
  - If the file has more than are stored, only the difference is imported. Two coffees in the file and one already stored imports one, which covers a partial-day export followed by a full one.
  - The same charge on two accounts is never a duplicate.
  - Descriptions match ignoring case, punctuation, spacing and a trailing store number, since a bank's file rarely spells a merchant the way SimpleFIN or an earlier export did: `NEIGHBORHOOD GROCER #12` on the same day and amount is the stored **Neighborhood Grocer**. The preview names the stored row each skipped row matches ("Already here as Neighborhood Grocer"). Two different merchants on the same day and amount are still two rows A row that really is a second charge has **Import anyway**: tick it and the Import button counts it, then it is stored as a new row.
  - Account names match ignoring case and surrounding spaces (`VISA ` and `Visa` are one account), and a row with no account matches only other rows with no account. Renaming an account moves its stored transactions to the new name, so a statement imported after a rename still finds its overlap.
  - A stored transaction with no account (from an older import of a file without an Account column) is never treated as a duplicate of a named one. Instead, when a statement imported from the Import page matches it, the preview says "1 already stored without an account" and importing gives that stored transaction the statement's account rather than adding a second copy. Each stored transaction is claimed by one incoming row, so the same charge on a second account still imports. **Import all as new instead** skips the assignment. A folder of files assigns them the same way.
  - Bank CSVs carry no transaction ID, so a transaction you entered by hand that matches a bank row in every field counts toward the stored total.
- **Multi-account exports**: A file with an `Account` column puts each row in the matching account, so no account needs to be selected. When the file names an account fi-fore doesn't know, the Accounts step asks where each one goes, with a suggestion already picked and the reason beside it: **Same name** (`Everyday Checking - Ending in 4411` → Everyday Checking), **Your one credit card** (the only open account of the type the name implies, such as a Visa), or **No match** with a new account named from the file. Your own accounts come first in each picker, closed ones marked `(closed)`. A new account is added only when you import, not on Next. **Remember these for the next file with these accounts** is ticked, so the next import of the same export skips the step; **Change** on Rows reopens it, where **Forget these matches** asks again. A folder of files and bank-browser downloads use the same saved matches: a folder file whose accounts are all remembered skips Accounts, and one naming an account not matched yet asks on its own Accounts step
- **First import**: With no accounts yet, Import opens with one line on what it is for, and the Accounts step asks for a new account's name and type and creates it on **Next**. Any time, the Accounts step's **A new account…** does the same. A folder of files is desktop-only: in server mode the folder would be on the server, so the panel is disabled with "A folder of files is available in the desktop app." and its endpoints answer 404 (#1630)
- **After importing in the Import window**: "Reconcile in weekly check-in" and "See all transactions" close the Import window and open that page, refreshed, in the main window (the Import window can't run those pages itself). If the main window is still loading it waits for it, and if it is showing a non-app page (such as database recovery) it loads the app instead.
- **Categorization**: Transactions take the file's category or default to "Uncategorized". A transaction whose description matches one of your category rules (the description contains the rule's pattern, ignoring case) arrives in the rule's category instead, from every import: CSV, folder, bank browser and SimpleFIN. The bank's category is kept as the original
- **Category rules**: After you change a transaction's category by hand (Transactions or Needs Review), a bar offers **Always categorize "<description>" as <category>?** with an editable pattern (a trimmed suggestion, e.g. "VONS" for "VONS #2103 05/12"), the count it would change, example descriptions it also matches and the bucket the category counts toward. **Always do this** saves the rule, recategorizes matching transactions you hadn't set by hand, and shows **Undo**; **Just this one** saves nothing. When a rule already covers the description, the bar instead offers **Change your rule for "<pattern>" to <category>?** — **Update rule** moves the rows that rule set (never rows you set by hand), and its **Undo** restores the rule and the rows. A categorized row carries a **Rule** badge. New rules are **contains** rules: they match any description that includes the pattern, ignoring case; when several rules match, the longest pattern wins (a tie goes to an exact rule, then the older rule). Older **exact** rules keep matching the whole description and are never widened. Rules live on **Categories**: a category's row shows its rules ("Rule: contains Neighborhood Grocer"), the **With rules** chip lists every category that has one, and search finds a rule's pattern. ⋯ › **Add a rule** and a rule's pencil open a form under the row that says what the rule matches now and which charges Save would move, and from where, before you save; changing an edited rule's category offers to move the rows it set (**Change them** / **Only new imports**); **Remove rule** keeps the categories rows already have; each ends with **Undo**. A category a rule uses can't be deleted. `/api/category-rules` now opens Categories on **With rules**. The old same-description bulk prompt and its bulk recategorize endpoint are gone.
- **Transfers**: A card payment or move between your own accounts isn't spending or income. On a Needs Review row or a category line, **Mark as transfer** asks only for the other account; the transaction leaves spending, income, category totals and the 50/30/20 ratio, appears under a **Transfers** group with a Transfer badge, and **Unmark** puts it back in one click. Account balances still include it. When an import brings in both legs (checking out, PayPal in), fi-fore pairs them for you if the match is unambiguous, tags them **Auto-paired** and **Unpair** undoes it; anything ambiguous or already in your history shows as one row under **Looks like a transfer** in Needs Review, with **Mark as transfer**, **Not a transfer** under **Other ▾**, and **Pair all**.
- **Data Validation**: Invalid rows are skipped with console warnings
- **After import**: One notice says what happened, "6 added to Rewards Card · 3 need a category · Needs review", with **Undo** in it (#1114), then "N repeating charges aren't in your plan ›" when the history holds any, **Import another file** and **See them in Transactions** (the imported days). Rows your category rules filed and rows that took this file's account are counted on their own lines. A bucket fi-fore picked (a default or the Wants fallback) is marked **assumed** on the Categories page (its own **Assumed bucket** Show chip lists them); saving the row's bucket picker, changed or not, makes the bucket yours. The bucket chip's pencil is the one place to set, change or clear a category's bucket (the active rule's buckets, or the parent's; income categories have none), with Undo (#2477). Trends › How it adds up states in dollars how much of each bucket rests on assumed categories, with a **Review** link to those transactions. A failed import keeps Rows on screen with the reason, an **Import** button that retries the same file, and a **Start over** button. A folder of files runs each file through the same steps, "File 1 of 3" with **Skip this file** above them, asking only what that file needs (a file whose columns don't fit a saved layout goes to Columns, #2453). Rows then lists one check per file under one **Import N**, and the result is the same notice with one **Undo** for the whole folder, the repeating-charges link, a line for the files moved to the archive folder and one per file it couldn't import, which stays in the folder. Skipped and unreadable files stay in the folder too

### Home

The app opens on **Home**, the first navigation item, above Check-in.

- **Headline**: one sentence on the month (#2381): `December is on plan`, or the one thing that isn't, first match wins: it ends below zero, it has no plan yet, money out is already past the plan (`December's money out is $240.00 over plan`), or cash covers less than one month of planned Needs (`Cash covers 0.6 months of Needs`). Under it a muted line: `Ends at $18,554.98, $8.31 under plan · cash covers 4.8 months of Needs` (Projected EOM against Planned EOM, and the cushion), and **Open Check-in ›**. Then Check-in's three Cash tiles (Cash, In, Out) without their Still to come lists; each tile opens Check-in › Cash. The numbers are Check-in's [Cash](#cash-days) on its default account types.
- **Needs you**: one list of what needs doing, each row with its reason, a muted source line and one button; hidden when nothing does. `7 to review in December` (**Review**, Check-in › Needs review; each earlier month with newly imported rows to review gets its own row), transactions naming accounts you don't have yet (**Link them**), then accounts that need a re-login (**Reconnect**), were never imported or are stale (newest data more than 3 days old for a cash account, 7 for the others): `Chase Checking: not updated in 12 days` over `CSV from Chase`, with **Import CSV** (account preselected), **Sync** (disabled as `Sync in 6h` while the 8-hour sync window is closed), or **Open bank site** in the desktop app when the bank has a site and the account's last import was not an uploaded file (each import records whether it came through the bank browser; #2397); in the desktop app these open the Import window. Closed accounts never show.
- **Last month**: once last month has ended with transactions in it, its headline (`November held to plan: …`), In, Spent and Saved, how many lines ran over plan, and **November in review ›**; while new charges wait in it, `being updated · N new to check in` with **Check in November ›**. Hidden otherwise.
- **Ratio · {month}**: per 50/30/20 bucket, two columns on one scale, the same numbers as Trends › How it adds up: **Plan** (the month's plan items, a light tint) and **Actual** (spent so far solid, the plan still to come stacked on top as tint; a charge not yet matched to its plan item pays that item first, so it counts once (only a charge that could be the item's payee: one whose description shares no name with the item's transaction matching text leaves it whole); it also counts what a category with no plan typically spends, its 12-month average less this month's spending, shrinking with the days left in the month, labeled `typical, not planned` in How it adds up; spending alone, solid, once nothing is left to come), with the **Target** (the active budget rule's share) as a line across the pair, so a column passing its line is over and one stopping short is under. Under each bucket: `target 50% · actual +11`. Plan and Actual each link (**Breakdown ›**) to their block on Trends › How it adds up with the breakdown opened; the key links to **Budget Rules ›**. Below: `Spent $X of $Y planned`, Needs and Wants on every account as Trends counts them, so Home, Check-in › Ratio, Trends, Month in Review and Outlook read one Spent for a month; savings moves and card payments stay out (#2421). With no budget rule nothing is Savings, so it counts every expense. Check-in › Cash and Home's tiles read **Money out** instead, cash leaving the cash accounts, card payments and moves to savings included, so the two differ by design. With no plan items yet it says `Add your plan to see where you're headed`. Underline tabs switch between Targets, Scorecard, Gap and Columns; **Save as image** sits in the card's **⋯** menu.
- **Months ahead**: the months as money in and out (#1289, #1858): per month an Income bar and a Spending bar (expenses plus tax) with a Net line, three months back to six ahead on the default account types. Past months are solid; **Now** is this month's actual so far with the plan still to come stacked on top in a light tint; later months are plan only, light and dashed. No balance line: the headline carries the balance, and Trends keeps the full chart. Each bar's tooltip names the month and amount. Links to **Trends ›**.
- Nothing on Home repeats the sidebar: per-account balances and the Credit and Investment totals live there.
- Each card loads on its own; one that fails says `Couldn't load this. Reload to try again.` and the other still renders.
- The Getting Started checklist lives here, not on Check-in: one checklist for everyone (no guided or unlocked mode, #586), dismissable. With no accounts, Home shows only that panel.
- Onboarding, **Skip for now** on first run and **Skip the guide** all land on Home.

### Weekly check-in

The weekly habit this page supports is the Forward check: once a week, check what happened against the plan.

Check-in is the reconcile work surface: cash position, Needs Review and categories. The overview (Your mix, data freshness) lives on Home; Check-in links there with **Overview on Home ›**.

The sidebar's **sync box** (#2341), under the account balances on every page and in the phone's More menu, answers "how fresh is my data": `SimpleFIN synced today` (#2475), any bank behind on its own amber line (`Amex: SimpleFIN synced 6 days ago`, or `Amex: SimpleFIN sync failed · See why`, the link opening Import where the problem and its fix show), and **Sync now**.

- **Banks** are SimpleFIN logins; a bank is aged by its oldest open account, so one account left behind shows. It is behind past three days, or when its newest attempt failed with nothing newer succeeding. The age comes from the last successful sync, not from the last imported row, so a sync that found nothing new still reads as current, and it is counted in the viewer's own days.
- **Sync now** opens the Import window on desktop (a spinner while it opens and an error with **Retry** if it can't), or the Import hub in a browser. Inside the 24-hour window SimpleFIN needs before the same data can be fetched again it is turned off with `Next SimpleFIN sync in 22h`, re-read whenever the balances reload.
- The headline's age is the oldest of the banks it counts. A login with an account that has not synced yet is listed on its own quiet line (`New Bank: SimpleFIN hasn't synced it yet`, or `Chase: an account SimpleFIN hasn't synced yet`), and before any sync at all the box reads `SimpleFIN hasn't synced yet`; `SimpleFIN sync failed` is kept for a failed attempt.
- Without a SimpleFIN link the box reads `Imported today` (or `No transactions yet`) and offers **Import**.
- On the collapsed rail only the button remains, as an icon with an amber dot when a bank is behind.

Check-in had a check-in strip with new / matched counts until #2341; the Needs review tab's count is the one number to work from now.

**Needs Review** is the one list to work from, grouped by what fi-fore thinks happened, quickest wins first: **Match suggested** (**Accept**), **Looks like a transfer** (**Mark as transfer**), **Off its plan amount** (**Update plan**), **No plan item yet** (**Find Match**), then **Plan items not seen yet** (**Still coming** in the month that is running: a planned charge not seen yet isn't late until the month ends, then **Missed**, listed but not counted, so the tab pill and Home agree with the month reading checked in). Each row has one primary button and an **Other ▾** menu with the rest (an off-amount row puts its one other answer, **Accept**, beside **Update plan**); each item sits in one group. Its heading counts one per row, and Home's `N to review` line repeats the heading of the month it opens.

- **Checked in**: a month is checked in once it has ended in the household's time zone and nothing in it is left to review but plan items it never saw, which are missed, not unfinished (Needs Review, its tab pill and Home still count them). fi-fore works it out on every read (`MonthStateService`), with no lock and no close button, so a charge dated in that month by a later import or bank sync sends it back to review on its own. Each month's count is kept per household until anything in its database changes (`ReviewCountCache`, keyed on SQLite's `data_version` and the connection's `total_changes()`, and on the day), so Trends, Outlook, Check-in and Home share one count instead of each working it out again. Check-in says `November is all checked in.` under the period row on this month once last month is, with **November in review ›**; Trends ticks a checked-in month's column and offers its **Review ›** and Outlook's row for this year says `11 checked in · December in progress`.
- **The month in review** (`/api/month/review?month=YYYY-MM`, last month without one): a checked-in month's picture, worked out on read from its figures (`MonthReviewService`). A headline (`November held to plan: spent $6,120 of $6,400 planned, saved 23%.`), then Money in, Spent, Saved and Unplanned (charges in categories no plan item covers, against the typical month) against plan with `▲`/`▼` and words; the ratio against plan and target; the month compared with the one before; what ran over (unplanned lines tagged) and under plan by $50 or more (`CELL_MARK_MIN`, Trends' mark); the missed charges (plan items the month never saw, reviewed or not, with the day their last charge landed on); what it did to the year's saved; and, as a warning that never blocks, any account whose balance on the bank's last day in the month differs from fi-fore's by more than a dollar (`Checking ends November $12 off your bank's balance on Nov 30.`). While new charges wait in the month it still shows, `being updated · 3 new to check in`, with **Check in November ›**. The first time a month is read checked in (on this page or Home's card), its totals and its over, under and missed lines are kept (`month_review_snapshots`, one row a month). Checked in again with a review that reads differently, the page says **What changed since Dec 3**: the items that entered or left those lists (`Car insurance arrived ($118.00), no longer missed`) and the totals that moved by a dollar or more (`Spent +$118`). The new version replaces the kept one, and the one before it is kept beside it, so the card stays until the review changes again; older versions are not kept. Home's **Last month** card shows last month's headline, In, Spent, Saved and how many lines ran over, with **November in review ›**, once last month has ended.
- **Plan item rows** look as they do on the Plan items page: named by their name (else their transaction matching text) with the category underneath, the amount in the forecast style and the frequency as a badge.
- **Past charges**: an unmatched plan item that was matched before shows a closed **Past charges · N** on its own full-width row under it: its last three matched charges before this month, one line each with date, description and amount, newest first, so you can see when and how it was paid.
- **Off-amount**: `Electric $148.00 · $38.00 above the $110.00 planned`, a matched charge that differs from its plan item by more than the threshold (Setup › **Surprises**, default 10%, applies on the next page load). **Accept $148.00** marks that month's plan item reviewed; **Undo** brings it back. Plan items are named by their name, else their transaction matching text, else their category, as in Coming up. A **category budget** whose month total runs off its amount joins the group the same way (`Groceries $612.00 · $112.00 above the $500.00 planned`); **Accept** reviews the budget, **Undo** brings it back, and a budget with no spending yet stays out.
- **Find Match** (here and on the Plan items page): one dialog to pick the transaction or forecast, from any month. When the pick lands in another month than a yearly, quarterly or every-N-months item's, or on another account type, **Match** first shows **Before matching, update the forecast?** in the same dialog, one box per question (move the item to that month; use that account type for future occurrences), clear by default; **Match** again links them. A row's one-click **Confirm** on its top match asks the same questions in that dialog (titled **Confirm Match**) when they apply, and matches at once when they don't.

### Trends

Trends (`/api/month`, #2432) shows the months side by side over one range, **6**, **12** or **24 months** (saved per household; a ⋯ menu holds **Print** and **Export Markdown**). Beside the range, **Cash**, **Credit** and **Investment** checkboxes pick the account types it counts: Cash and Credit by default, Investment off, since dividends and trades don't fit the spending and saving picture; the pick is saved per household, at least one stays checked, and a transaction on no account counts as cash. Every section reads the pick: the charts, sparklines, ratio bars, the months side by side and Wants · Where it goes (the plan side, the Needs card and cash at month end are unchanged, and drift with its **Update plan** and **Add to plan** reads every account, as Plan items does, since a plan line covers them all). One line under the range says what the money words mean over the pick: money in is income on cash and credit accounts (or on every account with all three checked), spent is Needs and Wants on them, counted when the card is used, saved is the difference, and transfers count in neither. So with Investment off, Trends' money in can differ from Home's and Month in Review's, which count every account. The page has four sections:

- **Overview chart**: actual and planned Needs and Wants bars, money in, saved and cash at month end, with this month shaded. Hovering a category row draws its line on the chart; hovering a month highlights its column. **Plan per month: Outlook ›** links to the year on Outlook, its months open.
- **Mix by month**: one bar per month, Needs, Wants and Savings as shares of money in, with the 50% and 80% lines and one sentence on how the ratio is moving. A month still to come reads from the plan and is drawn in tint and italics. **How it adds up ›** opens the month's 50/30/20 breakdown (`/api/month/mix`). Beside it, **Money in**, **Spent** and **Saved** against plan, and **Cash at month end**, each with a sparkline and its sentence.
- **Needs** (#2582): Needs' share of the plan's average month against the 50% line, and **Try a change**: A roommate, A cheaper place, A cheaper car or Another way to get around. Picking one opens a preview with the costs it stops at the plan's amounts and a field for each new amount; once an amount is typed it states Needs before and after (`Needs 54% → 39%, under the 50% standard from January 2027`) over the split before and after. Nothing is saved: **Keep as what-if** saves it as a what-if being tried, linked to What-if, and **Close** drops it. A roommate's rent comes off the home's cost, not counted as income.
- **Wants · Where it goes** (#2581): the last full month's Wants by category, largest first, each with its dollars, its share of Wants and the merchants it went to: the top 5 (`WANTS_MERCHANTS_SHOWN`) by amount, the rest as **Other**, a vendor's charges that differ by month or reference read as one merchant (the To sort grouping). Under each category one fact: its month against its average over the range's full months, and by how many points its share grew. The category opens its charges for that month on Transactions. Categories sit under their parent (the category just below Expense, #2697): a parent with Wants children shows their sum and opens, closed by default, to each child with its own dollars, share and merchants; charges filed on the parent itself show as a child of its own name, so the children add up to it. The Markdown export nests them the same way.
- **Months side by side**: months as columns (this month reads `so far / plan`, months ahead are italic, a checked-in month carries a tick, read as "checked in"), money rows first, then the Needs and Wants categories with their bucket's line. A cell more than $50 (`CELL_MARK_MIN`) off plan is marked `▲ over` or `▼ under`; the last column is a sparkline and **steady** or **varies**. A category whose plan drifts from its typical month offers **Update plan to $X**, which opens that line's Update plan dialog on Plan items with **‹ Back to Month**, or **Add to plan at $X** when it has none, which adds the line and refreshes the page in place, with an **Undo** that removes it again. At phone width the table scrolls in its own frame with the row names pinned, opened on this month.

The old addresses (`/api/dashboard`, `/api/monthly-dashboard`, `/api/monthly-summary`, `/api/forecast/projection`, `/api/reconciliation/:month/summary`, `/months`) send you to Trends; `/api/forecast?month=` sends you to the Plan items page for that month.

### Cash (Check-in)

**Check-in › Cash** shows three tiles (#2337): **Money in so far**, **Money out so far** and **Cash now**, each with a line icon, its figure solid and its plan under it ("of +$8,000.03 planned"; Cash now reads "as of Dec 12"). Under each, a dashed, lighter **Still to come** area gives the plan still to come and lists each open plan item (category icon, due day, name, amount) by date; items with no known day (a budget's unspent part, an item never matched) follow, and after five (`CASH_TILE_ITEMS_SHOWN`) a **+ N more** link opens the rest. Cash now's dashed area reads "Month ends at $X" and "$Y under (or over) the plan of $Z". The section's subtitle says where the month started ("Started Dec 1 at $11,746.10"; a future month "Starts … , projected"). A past month has nothing left to come, so it shows no dashed areas, its tiles read **Money in** and **Money out**, and its last tile reads **Cash at month end** against its plan. Money out turns red only when the month's spending so far is over its whole plan; the cash tile turns red with **Below zero** when cash is under zero, and the month-end note says **Below zero** when the month would end there. An item past its due day keeps its place in the list with its day in the attention colour, a "!" after it and "past due" read to screen readers (its name's hover title says "was due Dec 1, not matched yet"); an occurrence delayed into the month keeps its usual day but is never marked past due (#2366). The notes under the tiles leave out what the tiles already say: "Current cash as of" shows only when the newest data is older than today. One muted line under the tiles carries the other balances and the breakdown: "Also: cards owe −$640.25 · investment −$120.75 · How it adds up". Every figure opens its rows in the dialog below, the plan in Cash now's note included (How it adds up opens Actual Net's). The dialog's route answers only a figure the month's tiles show; a past month's Still to come, or a Planned EOM the tiles leave out, is a 404 (#2261). A future month's tiles read **Money in** and **Money out**, with its whole plan still to come. A positive card balance reads "cards in credit"; a card balance of exactly $0.00 is left off the line. An inferred card payment is one item in the list, "Card payment, Visa" linking to the card's page with `~` on its amount and "(inferred)" read to screen readers; Check-in has no separate note for it (#2365; Home keeps theirs). Plan items have no due day yet (#1332), so an item's day is the day of the month its last match landed on.

Behind the tiles, each figure is one cell of the same math, and its **How it adds up** dialog is titled by that cell (#1286, #2256) in the tile's words, from `cashStatusCellTitle()` which the tiles read too (#2400): **Money in so far**, **Money out so far**, **Cash now**, **Month ends at**, **Money out still to come**, **Money out planned** ("so far" only while the month is open; a future month reads **Cash today**, a closed one **Cash at month end**). The names in the table below are the cells' API names (`cell=actual-expense`). The Net cells have no figure of their own on the tiles; **How it adds up** in the muted line opens Actual Net:

| Row | Revenue, Expense, Net | Balance |
| --- | --- | --- |
| **Actual** | the month's cash transactions | **Current Cash** = Starting Cash + actual net |
| **Remaining** (Still to come) | the plan still to come: matched items drop out; a future month's whole plan | **Projected EOM** = Current Cash + remaining net |
| **Original** | the month's whole plan, matched or not | **Planned EOM** = Starting Cash + original net |

- **Over plan** on Money out compares the month's spending so far with its Original expense, the current month too now that the plan keeps a paid card payment (#2260, #2381); Home's headline uses the same rule.
- **What makes each number** (#1287): click, tap or press Enter on any figure on Check-in's tiles, and a dialog lists the rows that add up to it, with the figure's total at the bottom. Actual Revenue and Expense list the month's cash transactions, including a transfer leg to or from a card or investment account (marked Transfer, with the other account); a move between two of your cash accounts is left out. Remaining Revenue and Expense list the plan items still to come (what is left of a partly paid one, a budget's unspent part) and each inferred card payment, marked `(inferred)` with `~`; Original Revenue and Expense list the month's whole plan, including each inferred card payment already made this month (or in a past month), at what it paid and marked `paid <date>` (#2260). Whether a card's payment is inferred is decided as of that month, so a card whose habit later changes leaves a closed month's plan as it was (#2270). Starting Cash shows the end of last month's balance, or for a future month cash today, the rest of this month still to come and each month's plan in between. Current Cash shows starting cash plus actual revenue and expense, then **In your cash accounts**: each open cash account with its balance today and a muted line saying how it is figured (from your bank as of its day, from your statement of its day, or from entries since your opening balance; #1993), adding up to the same figure (this month and later months; #1888); Projected EOM its starting point plus the plan still to come; Planned EOM starting cash plus the whole plan. Escape, **Close** or a click outside closes it and puts you back on the figure. A future month's Current Cash is today's cash, as its label says. The same lists the figures are summed from fill the dialog, so the two cannot disagree.
- **Against the month plan** (#1288): Actual Net's dialog, for this month and past ones, also sets actual net against the month's whole cash plan and lists the rows that made the difference: **Not in the plan** (cash rows matched to no plan item, largest first, with date, account and amount), **Different from the plan** (a matched plan item, or a budget, whose rows came to more or less than planned, with planned and actual), and **Planned, not seen** (plan items with nothing in cash, inferred card payments included; "not seen yet" while the month is open). An inferred card payment already made is planned at what it paid, so it is neither unplanned nor missing (#2260). Each kind lists its five largest rows (`PLAN_GAP_ROWS_SHOWN`) and sums the rest into "and N more". A charge in an open item's category pays it first, as Projected EOM counts it. What no single row explains (a plan item paid in another month or from a card, a row matched to another month's plan) is one **Not tied to one row** line, so the parts always add up to the **Difference**. A month that went to plan reads "As predicted". Each row links to its line in Check-in › Categories, which opens its category and lands on it (`/days?month=…#item-t<id>`, `f<id>` for a plan item, `b<id>` for a budget).
- Days remaining and average daily spend are gone (#2337): the still-to-come items say more than a daily average.
- **Projected EOM** is Current Cash plus the *remaining* forecast on the current month: open cash plan items (one already paid, matched or not, is in Current Cash and not counted again) and each cash budget's unspent remainder, the same figure the next month's Starting Cash uses (#1262). The current month's Still to come totals on Check-in show those amounts.
- **A plan item past its due day** (#1891): with nothing matched to it, Check-in › Cash says so under the tiles, "Rent $2,000.00 was due Nov 1; not matched yet.", with **Match it in Needs Review** and one "The projected month-end still counts it." under all of them (Check-in › Cash shows at most three note lines; the rest sit behind "N more notes"), and the item's row in **How it adds up** reads "was due Nov 1 · not matched yet". It stays in still-to-come: fi-fore doesn't guess that an Uncategorized $2,000 charge was the rent (only a charge in the item's own category or one under it pays it), so dropping it could hide rent not yet paid. Matching the charge to the item (or reviewing the item) takes it out. Plan items have no due day yet (#1332), so it is the day of the month the item's last match landed on, clamped to a short month's last day; an item never matched, or one delayed into the month, gets no mark. A partly paid item says what is left: "Rent $500.00 left of $2,000.00 was due Nov 1".
- **When fi-fore and the bank disagree** (#1886): this month, for each linked cash account, Check-in › Cash compares the bank's balance with fi-fore's posted balance as of the bank's day, after the bank's pending rows. A gap over $1 left after pending (`CASH_GAP_TOLERANCE`; less is rounding) gets one line, largest first: "fi-fore $4,250.00 · bank $4,000.00 · $250.00 apart on Checking"; with pending rows the bank figure names them and "apart" is what they leave: "bank $3,900.00 including $100.00 pending · $250.00 apart on Checking". The account name links to the account's page, where the reading shows the same gap. A gap the pending rows explain in full gets no line (the pending note already says it), and a CSV-only account, one whose bank link was removed, one with a statement balance newer than the bank's day, or one with no starting balance to anchor it has nothing current to compare. Nothing changes the tiles or the ledger.
- **A future month** has its own math (#679). **Starting Cash** is the projected end of the month before: today's cash, plus what is still to come this month (open cash plan items and each cash budget's unspent remainder; matched items are already in today's balance, and a charge or deposit not yet matched to its plan item pays that item first, so it counts once, unless its description shares no name with the item's payee (an unrelated deposit in Other Income leaves the insurance payment still to come), the same rule as Home › Ratio's Current; a category with its own budget keeps its budget's netting), plus the cash plan of each month in between. **Projected EOM** is that Starting Cash plus the month's own plan. **Current Cash** reads **Cash today**. Starting Cash's **How it adds up** lists each step. Credit and investment plan items never count. The in-between months stop at 60 months out (`MAX_PROJECTION_LEAD_MONTHS`, same cap as Home's projection); the dialog lists each month counted.

### How plan items and balances count
- **Delayed and cancelled forecasts**: Delaying a forecast moves it. It leaves the month it was delayed from and counts in the month it was delayed to, on top of that month's own occurrence of a recurring forecast. A forecast can only be delayed from a month it occurs in, and a one-time forecast not past its end month. A cancelled forecast counts in no month it's cancelled for. Month, projected balances, and Check-in › Cash (still to come, month end) all follow this
- **Statement balances**: the balance you enter closes on its own statement date, so a transaction dated that day is already inside it. End-of-month balances and the current balance use the same boundary, so a transaction on the statement day counts once and stepping from one month to the next does not jump by it (#678). Statements are added and deleted on the account's own page; **Delete** on one acts at once and offers **Undo**; so does **Seed from Transactions**, whose Undo removes the accounts it made (#1583)
- **Closing an account** (#1888): on Accounts, **Close** on an account asks for the day it closed (today by default, never later, and not before its last transaction) and moves it to the **Closed** group with its close date and balance; **Undo** or **Reopen** puts it back. Nothing is deleted. What closed changes: the account's balance counts in every month before its close month, and from that month on it is out of Current Cash, the sidebar totals, Starting Cash, Projected EOM, Trends, Years and inferred card payments (a closed card gets none; a card last paid from a closed account still pays from cash). SimpleFIN stops syncing it at once (the link stays, so Reopen resumes it), and it drops out of freshness warnings, Home's Needs you, the import page's freshness, pending spend and the bank gap line. A CSV import can still add its missing rows; a row dated after its close month stays in Transactions and its category but counts in no cash figure. **Delete** is still there, in each row's ⋯, for an account made by mistake (off while it has transactions; #2469).

### Outlook (`/years`)

- **One page, no lenses** (design Y2, owner, 15 December 2026): the plan's net worth chart, the 50/30/20 split by year beside it (under it on a phone), the assumption chips, then a row per year. The old `/years?lens=…` links, Budget History (`/budget-rules/historical`) and Projection Settings (`/api/settings/projection`) redirect here.
- **Range**: the period chip opens **Choose a range**, 5, 10 or 20 years from this year (10 by default), kept as a preference (`year.range`).
- **Net worth on the plan**: one solid line, the plan's (`renderNetWorthChart()`, What-if's chart, #2465). A line under it says what the plan includes (`Includes A car` or `No what-ifs in the plan`) with **Compare what-ifs ›**; what-ifs are compared on What-if, not overlaid here.
- **The split by year**: this year's Needs, Wants and Savings as counted on Trends (`MonthTrendsService.getYearFigures()`: actuals behind, this month so far plus what it still plans, the plan ahead; Savings is what was saved, #2484), later years from the plan grown by the projection's rates (`planYearSplit()`, `services/yearSplit.ts`: income by the income growth rate, spending by inflation, Savings uninflated), each a bar with the rule's lines ticked. One reading line under it names the first year a bucket leaves its standard and where it ends (`The plan puts Needs past the 50% standard in 2027 (54%), about 58% by 2036.`), or that all three stay within it.
- **Assumption chips** (Investments, Cash, Spending, Income): each opens in place to a number field with **Save** and **Cancel**; saving refreshes the chart, the split and the rows and returns focus to the chip. A value outside the setting's bounds is refused in the chip.
- **Outlook rows**: net worth at the year's end, what it grew that year and the year's split. This year opens by default with its answer line (`2026 ends about $444 below the plan's savings: $22,881 came in, $12,057 spent, $10,823 saved so far; $739 of spending still planned through December.`) and its months: Done, So far or Planned, each with money in, spent and saved against the plan, its split bar, `$X over plan` / `$X still planned`, and **Open in Check-in ›** or **Plan items ›**. A later year opens to today's plan for its months, before growth and inflation (`GET /years/months?year=`).

### How Outlook projects net worth

- **Current year**: ends at December's expected net worth from the monthly forecast, the same calculation as Home's projection): today's balances plus each month's plan net (this month only what is still to come), so one-time and delayed items this year count and cancelled ones don't. No growth or interest is applied to accounts inside the year; an owned thing reaches December at its rate from its As of month, so a value entered months or years ago catches up in this year's row (#2611). Its Start is today's net worth.
- **Later years**: start from that December balance (cash, credit and investment) and add the recurring baseline: recurring forecast items annualized (one-time items are left out), active scenarios included, with each cash and investment account growing at its own rate (**Grows** on its account page; blank grows at the default for its kind, the Cash and Investments chips, `savings_interest_rate` and `investment_growth_rate`, #2580), and inflation and income growth from the assumption chips. The plan's money lands in the busiest account of its kind (most transactions: the everyday account), so it compounds at that account's rate; a kind with no open account holds it at the kind's default. The Cash and Investments totals are the sums of their accounts (`buildLedger()`, `services/accountGrowth.ts`). Income grows each year by the income growth rate (default 3%, the inflation default: income keeps pace with prices unless the household says otherwise), so with equal rates the Needs, Wants and Savings shares hold steady (#2057). Recurring outflows in Savings-bucket categories move from cash into investments each year, uninflated, instead of leaving net worth (#1822); an investment-account inflow the plan books as their other side (any category but an income one) is that same move, not extra income (#1835); a cash-account inflow in another category (a high-yield savings deposit) pairs the same way but stays in cash, so the contribution counts once (#1841); an investment-account inflow no Savings outflow pairs with (outside income categories) is new money into investments, grown at the investment rate, not at the savings interest rate (#1848).
- **What the household owns** (#2588, #2611): each home, car or other thing counts in net worth, starting at its entered value and compounding from its As of month at its own rate (**Grows** / **Loses** on its row in Accounts' Owned group, negative a loss, -50 to 20% a year) or, left blank, its kind's default: homes +3%, cars −15% and other things 0% a year, the `home_value_rate`, `car_value_rate` and `other_value_rate` settings on Outlook's chips (a chip shows once something of its kind is owned). A value never goes below $0. Accounts keeps showing the entered value and its month; only Outlook moves it. A line per thing under the chips states its value at the range's end and, with a loan Outlook projects, its equity against that loan, naming the years the loan owes more than the thing is worth as a fact (`ownedPathsOf()`, `services/ownedGrowth.ts`; `renderYearsOwned()`, `components/YearsOwned.ts`). What-if lines and Where Savings leads move with the same values.
- What-if compares its what-ifs from the same December balance.
- **Cards and loans** (#1892): cards are paid in full each month, so their balance is held where December leaves it, and a line under the chips says so: `Cards: paid in full each month; balance held at $X.` A credit account marked **Loan** in Accounts (its interest rate in % a year and its planned payment, a recurring base-plan item paid from cash, both optional) moves on its own: each month after this one, a month's interest on what is owed (rounded to cents) is added and the payment taken off, a quarterly or yearly payment spread evenly over the year, until nothing is owed; from the year after it is paid off, its payment stays in cash. The next lines name each loan: `Car loan: $12,000 owed, paid by Car payment at $500 a month and 4.5% a year; paid off by Nov 2028.`, or `...; $X owed at the end of 2036.` past the horizon, adding `The payment is less than the interest, so what is owed grows.` when it is. A loan missing its rate or payment is held at its balance and the line says which is missing, with a link to the loan's Payoff on its account page: fi-fore never guesses either. Home moves a loan the same way, from the month after this one, and infer no card payment for it, so the current year's net worth matches Home's December (#2149).
- **Current year's Income and Expenses** (#2482): money in and spent on Trends' definition (#2430), actuals for the months behind and this month so far, plus the plan still to come (what this month's plan has left beyond its actuals, then the months ahead), not twelve months of the recurring baseline. `MonthTrendsService.getYearFigures()` gives these figures, month by month, the year's Saved being the sum of its months.
- **Where Savings leads** (under the chips, #1816): today's Savings share (recurring income less recurring spending, as a share of recurring income; plan items in Savings-bucket categories count as saved, #1822) and the standard (the active budget rule's Savings target, 20% by default), each run through the same projection to the range's last year: `Where Savings leads: saving 14% today → $X by 2036 · at the 20% standard → $Y · $3,600 a year spent today instead` (`kept for tomorrow instead` above the standard). Facts only, no recommendation; the range moves the year.

### Database Design

- **better-sqlite3**: Lightweight, embedded SQLite database
- **Schema**: Simple transactions table with auto-incrementing ID
- **Performance**: Optimized for analytical queries and monthly aggregations
- **Migrations**: `src/database/migrations/NNN_name.sql`, each run in one transaction with foreign keys on. A migration that rebuilds a parent table (`DROP TABLE transactions` and rename) must include a `-- migration: foreign_keys=off` line: otherwise the drop fires `ON DELETE CASCADE` and wipes child rows such as reconciliation matches. With that line the runner switches foreign keys off for that migration, runs `PRAGMA foreign_key_check` before committing, and rolls back if any reference dangles

### Architecture Patterns

- **Repository Pattern**: Clean separation of data access logic
- **Service Layer**: Business logic isolated from routes
- **HTMX Integration**: Server-side rendering with dynamic updates
- **TypeScript**: Full type safety across the application
- **Readings** (`ReadingsService`, `src/services/readings.ts`): one source for every reading. A reading is a bucket off its standard by at least `RATIO_READING_MIN_GAP_PTS`, with its parts (largest `READING_NAMED_PARTS` categories plus other, whole percents that sum to 100), horizon (actual or forecast month) and streak (up to `READING_STREAK_MONTHS`). Figures come from `BudgetRuleService.getMonthMix()`, the same as the Mix lens. `renderReading()` is the one copy helper; its test runs the output through `findVoiceBreaches()`. No screen uses it yet.

### Importer API Mapping Contract

For `/api/importer/mappings`, fi-fore uses **one mapping per account** semantics.

- `POST /api/importer/mappings` upserts by `accountId`.
- If a mapping already exists for the account, it is updated in place and returns `200`.
- If no mapping exists for the account, a new mapping is created and returns `201`.
- `GET /api/importer/mappings/:accountId` returns the single active mapping for that account (or `null`).
- `GET /api/importer/mappings` returns at most one mapping entry per account.
- Multi-account mappings saved by the Import page (files with an `Account` column) belong to no single account. They appear in `GET /api/importer/mappings` with `accountId: null` and `accountName: "Multiple accounts"`.

This keeps importer behavior deterministic for standalone and host-integrated workflows.

## Navigation

- **Desktop (≥768px)**: a left sidebar with Home, Check-in, Trends, Outlook, a divider, then Transactions, Forecast, What-if and Setup. It collapses to a 56px icon rail; the choice is remembered per browser in `localStorage` (the nav works without it). Drag its right edge to widen it from 200 to 360px (default 232px), or focus the edge and use the arrow keys (Home/End for the limits); double-click resets it. The width is saved as a household preference (`/api/nav/width`) and cached in `localStorage` so it applies before the page paints (`public/nav-width-controller.js`); the rail stays 56px and expanding restores the width.
- **Mobile (<768px)**: a bottom bar with Home, Check-in, Trends, Outlook and More (Transactions, Forecast, What-if, Setup). Esc closes More.
- **Plan items** (`/api/forecasts`): decisions first, for the month on the period row (`?month=YYYY-MM`; `?applies=` still works). An answer card leads with how many plan lines need a decision, then Money in, Planned out, what has no plan line, yearly bills a year, and the plan's 50/30/20 split in an average month against the Budget Rules lines. One top bar: search, **Filters** (account, frequency, category, **Include what-if**, `?whatif=1`), **Group** (State by default, Bucket with each group's monthly total, Frequency; kept per household), **+ Add plan item**, and ⋯ (Import from a spreadsheet, Savings goals, Download). **Show** chips with counts open one state (`?show=off-plan|suggested|not-seen|matched|not-due|history`). Under State, **Needs a decision first** lists lines running off plan by the Trends drift rule (#2430; **Update plan** opens the shared form with the months behind the number on top: a bar per month, the plan line, the average, the highest month or another amount, and the month it starts from, next month by default; Save changes the line from that month, with Undo, #2464) and suggested matches (**Accept**, the shared confirm); **From your history** follows; Matched, Not seen yet, Not due and What-if fold to one line. Every line is the shared compact row (`components/PlanRow.ts`): label (`planItemLabel()`) with its state as a tag in words, how often, account, category with its pencil, amount (and what it costs a month where that differs), and ⋯ with **Edit** (the shared `generateForecastForm()` dialog) and **Delete** (an Undo notice, no confirm). A line that skips months (quarterly, every N months) shows the next 12 months it lands in. What-if lines are read-only with **Open in What-if ›**.
- **Account summary**: under the sidebar links, two sections split by a rule (#2736): spending (Cash and Cards totals) above, worth below (Investment, Owned and Loans, each once the household has one), each group expanding to its accounts (the total is the sum of those rows), one line per account with long names cut short; Owned lists each home, car or other thing at the value entered on Accounts. The worth section ends with a Net worth line and `Own $X · Owe $Y` under it, the same sums as the Accounts page (cash, investments and owned things, less cards and loans); a household with only cash and cards sees no worth section. Amounts show whole dollars; the tooltips keep cents. Balances are on the same basis as Check-in "current cash" (from transactions, statement-anchored where a statement exists; a linked investment account at its bank's value, #2420); balances stay in the text color; an account that needs you gets a flag beside its name: amber ⚠ when its connection needs reauthorization, it was never imported or it has no data for more than 3 days (a cash account) or 7 days (the others), red ● when a non-credit balance is below zero. The flag's tooltip says why and clicking it opens Import, or Live connections when the bank needs you to sign in again; a collapsed group, and the rail's group icon, show how many of its accounts are flagged. Hovering an account shows its balance basis (bank statement date, or from transactions), newest transaction day and last update day with its live source, or "Never imported". Clicking an account opens Transactions filtered to it (`/api/transactions?accountId=…`). The panel loads from `/api/account-summary` and reloads after any successful non-GET htmx request (import, sync, reconcile), via `public/account-summary-controller.js`; it ends with the sync box (see [Weekly check-in (Check-in)](#weekly-check-in-days)). On the collapsed rail only the totals remain, in each group's tooltip; the mobile bottom bar has no summary. No accounts: one line pointing at Accounts setup.
- **When each card gets paid** (#1864): A card's page, under How it's paid, says "Usually paid around the 25th (24th to 26th) from Checking (from 6 payments)". It reads the card's payments over 12 calendar months, this one included (`CARD_PAYMENT_HISTORY_MONTHS`): each credit on the card (its source is the other side of the transfer it is paired with; a move from another card is not a payment) and each transfer to the card whose only imported leg is the cash outflow. A credit under a quarter of the card's median credit (`SMALL_CREDIT_SHARE`) is a refund, cashback or top-up, not a payment, and credits within 4 days (`SAME_PAYMENT_MAX_DAYS`) are one payment's two sides, the one paired to a transfer kept. Then fi-fore scores two habits on the same payments (#1877). **Same day each month**: within a 20-day cycle (`MIN_DAYS_BETWEEN_CARD_PAYMENTS`, counted from the cycle's first credit) one payment counts, the paired one (the larger of two), else the first; the day is the median day of month (the earlier day on an even split), and it fits when 3 in 4 payments (`MIN_PATTERN_FIT_SHARE`) land within 3 days of it (`MONTHLY_DAY_TOLERANCE_DAYS`), so a weekend shift leaves it unchanged. **Every N days**: N is the median gap between payments, and it fits when 3 in 4 gaps are within 2 days of N (`INTERVAL_TOLERANCE_DAYS`); a household paid every two weeks that pays the card on payday reads "Usually paid every 14 days from Checking, next around Dec 3 (from 9 payments)". **Refunds** (#1904): on a card paid by transfer, an unpaired credit off the habit's day (every-N-days: with no payment an interval before it) is a return, so it never becomes the last payment or counts in the statement cycles. A card with no paired payment reads its unpaired credits as payments only when they add up to at least half (`MIN_PAYMENT_SHARE_OF_CHARGES`) of what the card was charged in the history window, so three refunds on a card nobody pays read "Not enough payment history yet"; a habit across month end reads as the day before it (the 30th, not the 31st). **Stopped** (#1920): a habit whose last payment is more than 2 missed cycles back (`STALE_AFTER_MISSED_CYCLES`; a cycle is the interval, or 31 days for a day of the month) reads "No payment since May 24" and the cash projection takes nothing for it: the card was closed or is paid from an account fi-fore does not import. On a card paid by transfer, an unpaired credit the monthly cycle passed over is a return and does not vote against the day, and the day of the month also needs a payment in 3 of 4 months, so a card paid on the 15th each quarter reads "No steady payment day". When both fit, the day of the month wins for a median gap of 29 to 34 days (`SHORTEST_MONTHLY_GAP_DAYS`, `LONGEST_MONTHLY_GAP_DAYS`); every 4 weeks, every 2 weeks or every other month reads as its interval. Neither fits: "No steady payment day (from 12 payments)". The source is the account most payments came from, the most recent one on a tie. Under 3 payments (`MIN_CARD_PAYMENTS_TO_INFER`), or payments spanning under 3 monthly cycles (a few weeks of top-ups), it says "Not enough payment history yet".
- **Card payments in the cash projection** (#1865): a card with an inferred payment day pays from its source account on that day, clamped to a short month's last day; an every-N-days card pays on each date its interval reaches, so a biweekly card can pay twice in one month (#1877). The card's page says the next one in its reading and lists the rest under Payments after that (#2471), and Check-in lists it in its tiles' Still to come (#2365), "Card payment, Visa (inferred) ~$1,240.00 on Nov 25 from Checking", the card name linking to the card's page. A payment whose day has passed with none seen reads "Card payment, Visa (inferred) ~$1,240.00 was expected Nov 25 from Checking; not seen yet" (#1909) and still comes out of cash until the habit goes stale (#1920), unless an outflow of about its amount (within a quarter) already left the source account since two days before the expected day with no transfer tying it to the card: its cash leg imported before the card credit, so it is not taken again (#2086); Remaining Expense, Projected EOM and a later month's Starting Cash take it from cash, and the card's balance owed drops by as much, so net worth is unchanged. The next payment is what the card owes since its last payment plus its share of this month's card plan still to come; each later month's payment is one month of its share of the card plan, split evenly across that month's payments (this month's plan still to come splits the same way). A card's share of the credit plan, which is per type, is its share of card charges over the last 3 months (`CARD_PLAN_SHARE_MONTHS`). A cash plan item saved for a card (a card's page's **Plan this payment** saves the card with it) replaces that card's inferred payment in its month, however it is worded, and never another card's; editing the item keeps its card, and it lets go of the card once it is no longer cash going out (#1908). The plan form's **Pays card** shows the card a cash item pays and lets the household pick one or None (#2731); once picked, the words no longer count. An older cash item with no card picked is read by its words: one whose category or transaction matching text says "card payment" replaces the inferred payment for the card it names, or every card when it says only that; words left over that name no card pay none (#2753). A card with too little history or no steady payment day, or whose payments were never paired to a cash account, projects as before.
- **Statement close day** (#1866): for a card paid on the same day each month, fi-fore tries every close day (1st to 31st, clamped to a short month's last day) and reads each payment as clearing the cycle that closed before it: the card's charges (a cash advance moved off it as a transfer included, a move of debt to another card not) from the day after one close through the next, net of refunds (an unpaired credit that is no cycle's payment, nor that payment's other side within 4 days). The close day fits when 3 in 4 payments (`MIN_PATTERN_FIT_SHARE`), and at least 3 (`MIN_CARD_PAYMENTS_TO_INFER`), are within 2% of their cycle's charges (`STATEMENT_FIT_TOLERANCE_SHARE`); a cycle that starts before the card's history is not read. When it fits, each projected payment is the charges of the cycle it pays: what the card was charged in it so far, plus the card plan for its days still to come (each day an even part of its month's plan; this month's days share the plan still to come). The card's page says "Statement closes around the 2nd; the next payment covers Oct 3 to Nov 2", the amount said once, in its reading. A card carrying a balance matches no cycle and keeps the estimate above; the card's page says "Statement close day not known yet, so the next payment is estimated from the balance and the card plan". When several close days fit alike (no charge between them), the middle one is named. The first payment runs from the day after the statement the last statement payment cleared (an extra payment after a close does not move it): a cycle whose payment never landed (missed, or not imported yet) joins it, and a statement already paid after it closed projects nothing. What every payment since the last statement closed left of it, when more than the fit tolerance (the one stray a fit allows may be a partial payment), is added to the next payment, and the card's page says so: "... covers Oct 3 to Nov 2 and $300.00 left from the statement before". When a short month clamps both the payment day and the close day onto its last day, that payment clears the cycle closing that day. A cycle date outside this year carries its year. A card paid every N days gets no close day: paying on payday clears a running balance, not a statement.
- **Trail**: after you follow in-app links, a slim trail under the page header shows how you got there (`Home › Check-in › Transactions`); click an earlier page to return to its exact URL, filters kept. A main navigation item (sidebar or bottom bar), or a full load of another page, starts a new trail; on phones only `‹ <previous page>` shows. Kept for the session only (`sessionStorage`), via `public/breadcrumb-controller.js`.
- **Setup** (`/api/setup`) groups the former Admin pages: Data (Accounts, Categories, SimpleFIN connection, Bank Setup, Labels, Label report), Plan (Budget Rules, Surprises), App (Backup & Restore, What leaves this machine, About).
- **Accounts** (Setup › Data, `/api/accounts`): an answer card, "You own $X and owe $Y. Net worth today: $Z." (the same figure Outlook starts from), with cash, investment, cards (next payment) and loans (payoff month); then search, **Add account** and ⋯ (Seed from Transactions, SimpleFIN connection), Show chips (All, Needs a look, Cash, Cards, Loans, Investment, Closed) and one compact row per account under Cash, Cards, Loans and Investment: its state in words with both figures (`Bank says $800.00 · $40.00 less`; a card says what the bank says is owed, `Bank says you owe $240.00 · $40.00 more` (#2541); `Off by $12.00 vs the Nov 30 statement`, `Matches the bank`), its transactions, a card's next payment or a loan's rate, payment and payoff, the balance, **Check** only when something is off, and ⋯ Statements / Edit / Import older history / Close / Delete (Delete asks by name, and is off while the account has transactions). Closed accounts fold into a Closed group with **Reopen**. A loan sits in its own Loans group, out of the Cards total, and the sidebar adds a Loans line.
- **An account's page** (`/api/accounts/<id>`): a row's name opens it, and so do the account links on Home › Needs you, Check-in (the bank gap line, an inferred card payment), Outlook (a loan's missing terms). One sentence says what it holds or owes and what backs that figure (the bank, a statement, or nothing yet: "add a statement to check it"); four facts: today's balance, the next card payment, a loan's payoff or the latest transaction, the bank's balance and the latest statement; the history range. **Statements** lists every statement, newest first, with **Add a statement** (a dialog that says the date in words) and **Delete** with **Undo**; ⋯ Statements and a statement gap's **Check** land there. **Latest transactions** shows the newest three (`LATEST_TRANSACTIONS_SHOWN`) on the Transactions row and links all of them in Transactions, filtered to the account. Edit, Close, Reopen and Delete work here as on the list; Delete goes back to Accounts. A credit card's page is what Credit View was: its reading says the next payment once, "You owe $1,418.01. The next payment, about $1,272.52, comes around Dec 25 from Everyday Checking." (a hand-planned one: "The next payment, $1,300.00, is the one you planned by hand for December."), and its second fact is what it spent this month. Below the reading, **Spent and paid, by month** draws the last 3 months (`CARD_CHART_PAST_MONTHS`), this one so far and the next 2 (`CARD_CHART_PLAN_MONTHS`), spent and paid side by side and the planned payments dashed; **<Month> by category** lists this month's charges in their bucket's colour; **How it's paid** gives the payment habit, the statement cycle and the payments after the next. **Plan this payment** opens the plan item form for a one-time cash payment of the next payment, named for the card, which then stands in for fi-fore's guess. A loan is never offered as a card (#2450).
- **A loan's page**: once the loan's planned payment has been matched to a payment from cash (which sets its day of the month), each payment day since the latest statement takes a month's interest on and the payment off, by the same rule as Outlook: "You owe about $248,056 after the Dec 3 payment of $1,650 ($1,294 interest, $356 off the loan). The Nov 30 statement said $248,412.37." Owed today and the Accounts row (`Nov 30 statement · about $248,056 after Dec 3`) give the same figure. A newer statement replaces it; so does a bank's balance for the loan, or the loan's own rows after the statement. The balance itself, and every total, stays the statement's. **Payoff** says when it ends (`At 6.25% and $1,650 a month it's paid off around Aug 2051.`) and draws what is owed at each year end, from Outlook's loan path, with **Change rate or payment** (or **Add rate and payment** when either is missing) opening Edit at the rate. Outlook's line about a loan's missing terms lands on this section.
- **Categories** (Setup › Data, `/api/categories`): an answer card, then search and Show chips (In use, Assumed bucket, Unused, All) over one compact row per category, grouped under its parent: its bucket (set here only, with Undo), its charges linking to Transactions, and ⋯ Rename / Move under… / Merge into… / Delete with Undo. A used category can't be deleted; Merge into… moves its charges, plan lines, rules and children to another category and removes it, with one Undo (#2478). Unused categories read gray, here and in every category picker.
- **Labels** (**Setup › Data › Labels**, `/api/label-setup`, #2139): every label with how many transactions and plan items carry it. **Rename** edits it in place and refuses another label's name in words; **Delete** names the label and what it comes off, then removes it from every item (no undo, so it confirms).
- **Label report** (**Setup › Data › Label report**, `/api/label-report`, #1143): pick a label and a date range (this year by default) and see what it spent, what the plan items carrying it plan inside the range, and what remains (`Over plan` when spent passes planned), then every transaction with it, oldest first, each opening Transactions on its day under the label (the latest 200 when there are more; the exports and Transactions carry them all). Spent counts a refund against the charges; income (by the app's income rule: an income category, as rent on a rental's label, or a deposit still Uncategorized) stays out of Spent and Planned and reads as **Money in**, with what the plan expects in; a transaction's own labels win over its matched plan item's, as everywhere; an item with two labels counts in full in each label's report; transfers between your accounts are left out and counted in a line, except a payment from a cash account to a credit account marked **Loan** in Accounts, whose cash side counts as spent, since a loan has no charges of its own; a card payment stays out, since the card's charges are the spending. A plan item counts in every month the range touches, as the forecast views count it (delays and cancellations included, an active what-if's lines in its plan months); the range is at most 30 years. With no plan item in range there is no Planned or Remaining. **Export** downloads the same rows and totals, with no account names, so a file you share carries no bank names or account numbers, as **CSV** (transactions, then label, range and totals with Money in and Planned in; UTF-8 with a byte order mark), **Excel** (Summary, Transactions and Plan items sheets, written with the #1302 writer) or a **PDF receipt** (label, range, totals and generated date, 40 transactions a page, plain Helvetica text written by `src/utils/pdfDocument.ts`). All three are made on your machine with no new dependency and no outbound call; text a spreadsheet would run as a formula gets a leading `'`. One fixed view, no report builder.
- **How fi-fore works** (Setup › App, `/api/how-it-works`, #2298): the start page's explanation again, at any time (`HowItWorksView.ts`): the sample household, the weekly loop, what 50/30/20 means, good to know, and the ways to add a bank. It reads and changes no household data.
- **About** (Setup › App, `/api/about`): the version and **Request a feature or report a problem**, a `mailto:` link to `REQUEST_ADDRESS` (`src/models/RequestContact.ts`) with the app version and, on desktop, the OS filled in, never household data. Desktop also has it under Help. No network call from the app (#1867).
- **Desktop link guard** (`src/electron/externalLinks.ts`): an app window keeps the app's own pages, sends any other `http(s)` link to the system browser, and hands the mail app one kind of `mailto:` only, a simple draft: one plain address, at most a `subject` and a `body`, each once and written as `encodeURIComponent` writes it (no raw `?`, `;`, `#`, space or line break), the subject free of control, format and line-break characters, no other header (`cc`, `bcc`, `to`, `attach`, …), and no longer than `MAIL_DRAFT_MAX_LENGTH` (2,000 characters; `isSimpleMailDraftUrl()` in `src/utils/mailDraft.ts`). Every other scheme opens nothing. Owner decision, 23 December 2026 (#2689): widened from the request address alone (#2074) so **Ask about it** on Check-in can address anyone; the user reads and sends the draft in their own mail app.
- **Ask about it** (Check-in › Needs review, a charge's **Other ▾**): a short inline form, who to ask (remembered per household as the `ask_about_recipient` preference) and a message prefilled with the charge's amount, description and date, never its account. **Open mail draft** hands that draft to the mail app and notes the charge (`Asked partner@example.com on 2026-12-22`, the `transactions.notes` column); the charge stays in Needs Review with the note on its row. Nothing is sent by fi-fore.
- **What leaves this machine** (Setup › App, `/api/what-leaves`): every host the app contacts, what it sends and when, from one constant (`OUTBOUND_DESTINATIONS`, `src/config/outboundDestinations.ts`), under the tier label "Can't read it". The desktop update check (fi-fore.com, reached by a redirect from prometheusgr.github.io; it carries the release file name for your OS, your system language and your IP address, no install ID, no household data) and an update download the household clicks (github.com, then release-assets.githubusercontent.com) are listed on desktop; SimpleFIN Bridge only once a bank is connected. On desktop the update check row has a switch, **Check for updates when fi-fore starts**, on by default and saved as the `update_check_enabled` preference; off, the app never sets up the updater, so no request is made, and a change takes effect the next time fi-fore starts (#1884). `test/outboundDestinations.test.js` fails when production code names a host the list lacks. The desktop app also runs by the list (#1883): every Electron session except the bank browser's (`persist:bank-browsing`, the bank's own site) cancels a request to any host that is neither loopback nor listed, redirect hops included (`src/electron/sessionGuard.ts`), and main-process requests (SimpleFIN) go through `guardedFetch` (`src/utils/guardedFetch.ts`), which refuses an unlisted host before sending and never follows a redirect itself. Both log `Blocked a request to <host>: not on What leaves this machine` to the console, the host only. Links you open go to your own browser (`shell.openExternal`), outside the rule. The spellchecker uses the OS one on Windows and macOS, and any dictionary download Chromium still tried there would be blocked and logged; on Linux it is off, since Chromium would fetch Hunspell dictionaries from Google.
- **Sample household** (Setup, last group): **Open sample household** switches every page to a made-up household in its own database file (`<your database>.sample.sqlite`, beside the real one; per household in server mode): checking, a credit card, savings and a brokerage account, four months of transactions dated relative to today with the last week left to check in, monthly plan items, and every Check-in › Cash trust state: a stale bank link (savings), a bank gap and a pending charge (checking), a card payment on its inferred day and an overdue plan item (the gym fee; #1994), and yearly property tax and home insurance (the property-tax month takes Needs over 50%); and one what-if being tried, A car (#2466). It opens on Check-in › Ratio (`/days?tab=ratio`, #2169), so the first reading is in view; every other household keeps Days' default tab. First run offers the same as **Explore with a sample household**, under Connect your bank. While it is open every page starts with "Sample household: nothing here is real" and **Start with my own data**, which goes back to your data (first run, on a new install). **Reset sample** rebuilds it; **Back to my data** returns to the real database, which never holds a sample row, and closes the sample's connection (its file stays, so reopening it the same day keeps your edits); in server mode open sample connections are capped like household ones (#1571). Opening it again on a later day rebuilds it so its dates stay current. Backup & Restore always works on your own data. The choice lives in the running app only: a restart opens your own data.
- **Trends** (`/api/month`) opens on the overview chart, then the ratio by month and the months side by side (see [Trends](#trends)). **How it adds up** (`/api/month/mix`, a month's period row with `‹ ›` steppers and a **Trends ›** link back): 50/30/20 as **Current** (or **Actual** for a past month, or when nothing is left to come) and **Plan** blocks; **Plan** is the plan items, **Current** (current month only) is one bar with actuals solid and the plan still to come hatched, the same control as Home's Current row. Each block has a **How it adds up** breakdown: each bucket's dollars and share of the total, the categories behind it (linked to that category's transactions for the month, or to its plan items for Forecast) and what no category explains (`Income not spent` in Savings, `Other` elsewhere), so the lines add up to the bucket; `?breakdown=actual|current|forecast` opens one; the plan side honours delays and cancellations. Trends' other pieces have homes elsewhere (#2431, #2432): this month's plan items and their totals against plan are on Check-in › Categories, and editing them on Plan items (`/api/forecasts?month=<month>`); the old Monthly Detail page is gone, and `/api/monthly-detail?month=&category=` opens Transactions filtered to that month and category; Credit View is each card's own page under Accounts (`/api/accounts/<id>`, #2471), and `/api/credit-spending` and `/api/accounts/credit` redirect to the card in `?card=`, else the first card, else Accounts; Check-in › Ratio carries the month's **Room to spend** (`/api/month/room`) and its **Category notes** (`/api/reconciliation/<month>/notes`, read-only, edited from a category on Check-in › Categories). Scenarios is **What-if**.
- **Trends** (#2430, data for the readings-first Trends page, #2432): `GET /api/month/trends` returns per-month money in, spent and saved, the Needs/Wants/Savings split against the active rule's lines, cash at month end, category drift and one reading per trend in words, over a 6, 12 or 24-month range (half back to this month, half ahead; `PUT /api/month/range` saves the household's pick, 12 by default, and answers the page). `PUT /api/month/account-types` (form field `accountTypes`, repeated) saves which account types the actuals count, `cash` and `credit` by default, and answers the page; with none it refuses (400). One definition: **money in** is income categories on every account, no transfers; **spent** is Needs + Wants on every account, counted when the card is used (card payments, transfers and Savings moves excluded); **saved** is money in less spent. The planned line is Years › Charges' figures, so the two agree. Cash at month end is the balance for past months and Home's projection from this month on. `categories` lists each Needs and Wants category per month against its plan line, with its steadiness and the plan action Trends offers. Drift lists a Needs or Wants category $50 or more over or under its plan line (`DRIFT_MIN_GAP`), or spent on with no plan line ($10 a month or more), every one of the latest 3 full months (`DRIFT_MIN_MONTHS`). Readings call money in and savings **steady** when they vary less than a coefficient of variation of 0.2 (`STEADY_CV`), spending on plan within $25 a month (`SPENDING_ON_PLAN_DOLLARS`), and name a planned month ahead that saves under half the usual planned month (`DIP_SHARE`); constants in `src/services/monthTrends.ts`.
- **Irregular plan charges** in the mix (`src/services/comingUp.ts`): Mix names an irregular plan charge that is at least a quarter of its bucket's planned spending (`Needs includes Property tax $3,200.00, yearly`). Forecast and Current ratio badges are neutral (no warning color or glyph); only actuals get the warning badge.
- **One forecast form** (`generateForecastForm()` in `src/views/components/ForecastForm.ts`, driven by `public/forecast-form-controller.js`): Add and Edit on the Plan items page, and **Create plan item** from Check-in, Needs Review and Transactions, all open the same dialog with every field: category (with **+ New Category**), amount, every frequency, timing (start, end, repeat interval), forecast type, account type, scenario, a **Name** (what the household calls it, shown in every list; the import template's Name column fills it and the matching text) and **Transaction matching text** (what the bank's description contains; the only text matching reads). A plan item with no name is listed by its matching text, else its category (#2283). Past charges that match suggest a start month, with the charges listed and **First seen** dated: adding or creating pre-fills the start; editing keeps the saved start and offers **Start <month>** instead. Editing also shows the last matched charge against the amount typed and the average of the last 3 matched charges (`RECENT_ACTUALS_WINDOW`), each with a **Use** button, from `GET /api/forecast/items/:id/history`.
- **Every N months** (Add, Edit or Create forecast): Frequency **Every few months** with **Repeats every** 2 to 24 months and a required **First month**. Stored as `frequency = monthly` with `interval_months` (migration 071); the item lands in the first month and every N months after, in Trends, Check-in, What-if and Years (`src/utils/forecastApplicability.ts`). Existing items keep `interval_months` NULL and behave as before.
- **What-if** (`/api/scenarios`): pick up to three what-ifs to set against the plan (`?compare=1,3`), and **Together too** for their sum (`&together=1`). The page leads with the answer in words and net worth by year to ten years out (plan solid, each what-if dashed, Together dotted), with each one's Needs/Wants/Savings split beside it and the bucket it moves most called out; then the figures side by side, years ahead first, then the month; then each what-if's lines, edited in place with the shared plan item form. Each what-if's ⋯ has Rename and dates, Duplicate, **Take out of the plan…** (once it is in the plan) and Delete with Undo (kept as a snapshot in `removed_scenarios`, migration 095). **Add to plan…** under a what-if's column (**Add both…** under Together, one step and one Undo) asks the month it counts from, its first month by default and never before this one: Home, Check-in, Trends and Outlook count it from then and the months before stay as they were. **Take out of the plan…** asks the month it stops counting; from its first month in the plan it is Trying again. Both end on the Undo notice; the months are `plan_from` and `plan_until` on `scenarios` (migration 097). The figures come from `GET /api/scenarios/analysis/effects` (#2465). An old `/api/scenarios/<id>` address redirects to `?compare=<id>`. The sample household ships one what-if, A car.
- **What-if starters**: **+ New what-if ▾** (and the cards on an empty page) lists A child, A car, A home, A job loss and Stopping work. Picking one creates a what-if starting next month with that event's lines (for a child: a one-time setup, childcare, medical and less income during leave), each with its category, frequency and start month and a $0 amount; fi-fore sets no amounts, so the first line opens ready for one. The starters are fixed data, `SCENARIO_STARTERS` in `src/models/ScenarioStarter.ts`. Four more change a need: **A roommate** (rent coming in, filed under the home's category so it lowers the home's cost and Needs, not counted as income), **A cheaper place** (today's home cost stops, a new one starts), **A cheaper car** (today's car payment, fuel, insurance and upkeep stop, new ones start) and **Another way to get around** (the car's costs end, a transit or bike cost starts). Each opens with the household's own plan items: a line that stops today's cost carries that item's amount, frequency and last month, under its category, set against the plan from the what-if's month; a cost the plan doesn't have, and every new amount, comes in at $0 under the starter's category, and the first new cost opens for its amount. They are ordinary what-if lines (`resolveScenarioStarters()` and `starterScenarioItems()` in `src/services/scenarioStarters.ts`). When a what-if moves a bucket across its standard, the split's words name the month: `Needs 65% → 49%, under the 50% standard from January 2027`. fi-fore states the effect and never suggests which change to make.
- Markup comes from `generateNavigation()` in `src/views/NavigationView.ts`; behavior from `public/nav-controller.js` (`NavController`, document-level delegated listeners, so HTMX swaps need no re-binding). The sidebar Import item (above Transactions) is `data-action="open-import-window"`, handled there too; it opens `/api/import`, the Import hub.

## UI Update Pattern (HTMX + Controllers)

Use this as the default approach for future UI changes.

### When to use a controller

Create a controller in `public/*-controller.js` when a screen has one or more of:

- Multiple interactive controls with shared state
- Dynamic section updates after HTMX swaps
- Embedded browser/webview interactions
- Expand/collapse trees, chart modes, or modal-heavy workflows

### Rules for new UI work

1. Keep views in `src/views` pure and server-rendered (`data -> HTML`).
2. Avoid inline handlers like `onclick`/`onchange` in generated markup.
3. Use `data-*` attributes and bind listeners inside the controller.
4. Initialize controllers on `DOMContentLoaded` and after `htmx:afterSwap`.
5. Re-bind safely after swaps to avoid duplicate listeners.
6. Keep HTMX responsible for navigation/content swaps; keep controllers responsible for client-side state and interactions.
7. If migrating older code, keep temporary `window.*` compatibility wrappers that delegate to controller methods.

### Suggested lifecycle template

```javascript
const FeatureController = {
  initialized: false,
  init() {
    if (this.initialized) return;
    this.initialized = true;
    this.bindEvents();
  },
  bindEvents() {
    // attach listeners here
  },
};

document.addEventListener("DOMContentLoaded", () => FeatureController.init());
document.addEventListener("htmx:afterSwap", () => {
  FeatureController.initialized = false;
  FeatureController.init();
});
```

### Testing checklist for future updates

- Add or update `test/e2e/*-controller-lifecycle.spec.ts`
- Confirm controller loads and initializes
- Confirm behavior still works after HTMX swaps
- Confirm no inline handlers remain
- Use `data-testid` selectors for stability

## Development Guidelines

### Code Organization

```typescript
// Service layer handles business logic
const service = new TransactionService();
const summary = await service.getMonthlySummary();

// Repository layer handles data access
const repo = new TransactionRepository();
const transactions = await repo.findByMonth(month);
```

### API Design

- **RESTful routes**: `/api/transactions`, `/api/monthly-summary`
- **HTMX-friendly**: Returns HTML fragments for dynamic updates
- **Direct loads**: Page routes just return their `wrapWithNavigation()` fragment. The `appShellForPageLoads()` middleware (`src/middleware/appShellForPageLoads.ts`) wraps it in the `public/index.html` app shell when the request is a browser navigation (reload, opened URL) rather than an HTMX swap or a scripted `fetch()`, and sets `Vary: HX-Request`. The shell's `<main id="main">` is the only `#main`; the wrapper's content div has no id.
- **Error handling**: Consistent error responses with user-friendly messages

### Frontend Best Practices

- **Progressive Enhancement**: Works without JavaScript, enhanced with HTMX
- **Responsive Design**: Table scrolls horizontally on smaller screens
- **Sticky Headers**: Category column and totals remain visible during scroll
- **Accessibility**: Proper ARIA labels and keyboard navigation

### Performance Optimization

- **Efficient Queries**: Pre-calculated category totals to avoid redundant calculations
- **Minimal DOM Updates**: HTMX only updates changed sections
- **Database Indexing**: Optimized for date and category queries

## Data Security

Privacy is two questions: who can read your money, and for how long. On desktop and self-host there is no server copy of your history, so nobody at fi-fore can read it, and there is no retention window to publish or delete.

- **Local storage**: all data lives in one SQLite file on your hardware (`data/transactions.sqlite` on desktop). It stays as long as you keep the file.
- **Only this computer reaches the desktop server**: it binds `127.0.0.1` (#1628), answers only requests addressed to `localhost:<port>` or `127.0.0.1:<port>` and refuses a write sent from another origin (403), so a web page open in your browser cannot read or change your data (#1629). Server mode leaves Host to its reverse proxy and cross-site writes to its `SameSite=Lax` session cookie.
- **No account, no telemetry**: no fi-fore account is needed and no usage data is sent. The packaged desktop app checks fi-fore's public release page for updates; that request carries no household data.
- **No AI vendor in the path**: the app has no AI features today and sends nothing to an AI service.
- **The only third party is the one you choose**: bank sync goes through SimpleFIN Bridge with your own token. It sees your transactions; fi-fore never sees your bank logins and stores only the access token. A bank that needs a re-login stops syncing and nothing is substituted; the data already synced stays in your database. CSV import has no third party at all.
- **Your data leaves with you**: back up or download your database (the SQLite file) any time, free. There is no whole-database CSV export; the Label report downloads one label's transactions as CSV (below).
- **Download as Excel** (**Setup > App > Backup & Restore › Export**, #1302): one `.xlsx` workbook, made on your machine (or your server), for your own formulas and pivots. Like backup, it is always your own data, never the sample household. Sheets: **Plan** (every plan item: name, transaction matching text, category, bucket, amount, frequency, start and end month, account type, what-if, labels), **Months** (for the chosen year, plan against actual per category per month, plus each month's Total income, Total expenses and Net, the same figures as Month Summary), **Transactions** (every transaction: date, description, amount, category, bucket, account, matched plan item, transfer, and labels as the row shows them, its own or its plan item's) and **Readings** (the 50/30/20 readings for each month of the year). The year defaults to this year. Money cells are numbers in a currency format and dates are real dates; there are no formulas or macros, and the header row is frozen. Accounts appear as `Cash account 1`, `Credit card 1` and so on, never by name, so the file carries no bank names, account numbers or tokens. Text that starts with `=`, `+`, `-`, `@`, a tab or a carriage return gets a leading `'`, so a spreadsheet never runs it as a formula (OWASP CSV injection). Written with `node:zlib` only: no new dependency, no outbound call.
- **Backup Strategy**: back up regularly (**Setup > App > Backup & Restore**, or copy `data/transactions.sqlite`). A manual backup takes an optional passphrase: with one, the file (`.sqlite.enc`) can't be read without it, and a forgotten passphrase can't be recovered by anyone. Restore asks for it when the file is encrypted. Automatic close-time backups stay unencrypted.
- **Hosted** (not shipped yet) is different: we run the server, so we can read it; only policy and controls stop us.

## Troubleshooting

### Common Issues

1. **Double Windows**: Dev script launches Electron window (intended) - close any browser windows
2. **Port Conflicts**: App automatically tries ports 3000-3010
3. **Database Errors**: Ensure `data/` directory has write permissions
4. **CSV Import Fails**: Check file encoding (UTF-8 recommended)

### Debug Mode

```powershell
# View detailed logs
npm run dev
# Check browser dev tools in Electron window (Ctrl+Shift+I)
```

## Future Enhancements

- **Filtering**: Add date range and category filters
- **Trends**: Seasonal spending analysis and trend visualization
- **Budgeting**: Set category budgets with variance tracking
- **Export**: PDF reports and CSV export functionality
- **Backup**: Automated backup scheduling

## Technology Stack

- **Frontend**: HTMX, HTML5, CSS3, TypeScript
- **Backend**: Node.js, Express.js, TypeScript
- **Database**: better-sqlite3 (embedded SQLite database)
- **Desktop**: Electron (cross-platform desktop app)
- **Build Tools**: TypeScript compiler, Concurrently, Nodemon
