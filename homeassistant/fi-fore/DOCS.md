# fi-fore Home Assistant add-on

Runs the fi-fore multi-household server on your Home Assistant box. Your
financial data stays on that machine.

## Installation

1. In Home Assistant, go to **Settings → Add-ons → Add-on Store**.
2. Open the **⋮** menu → **Repositories**, and add
   `https://github.com/prometheusgr/fi-fore`.
3. Find **fi-fore** in the store, then click **Install**.
4. Click **Start**, then **Open Web UI**.

On first start there are no households yet: opening the web UI takes you to
`/setup`, where you create the first household and its first member.

## Configuration

| Option           | Default | Description |
| ---------------- | ------- | ----------- |
| `session_secret` | blank   | Secret that signs login cookies. Leave blank and the add-on generates a random one on first start and keeps it. Changing it logs everyone out. |

### Port

The web interface listens on port `3000` inside the add-on. Change the host
port under the add-on's **Network** section if `3000` is taken on your box.

### Time zone

Each household counts "today" in its own time zone, the same day for every
member. The household takes the zone of the first browser that opens it;
change it under **Setup → Time zone**. Until then, and after choosing "The
server's zone" there, the household uses the add-on's zone.

### Data

Household data lives in the add-on's private storage (`/data` inside the
container). It is not configurable: that is the directory Home Assistant
includes in its backups, so a full or partial Home Assistant backup that
includes this add-on also backs up your households. Home Assistant stops the
add-on for the few seconds the backup takes, so the databases are captured in
a consistent state.

## Updating and backups

Home Assistant offers an update when a new version is released. The add-on is
built on that version's published fi-fore server image, so an update can fail
to build in the short window before the image is published: try again a
little later. Take a Home Assistant backup that includes this add-on first
(or download one under **Setup → App → Backup & Restore** in fi-fore). Your
households are migrated when each one is next opened. A newer version may not
be undoable: restore the Home Assistant backup to go back.

Home Assistant backups hold your whole financial history, so keep a copy off
the box and protect it like the box itself. For first run, restores, going back
and the privacy tradeoffs of self-hosting, see
[First run, backups and upgrades](../../README.md#first-run-backups-and-upgrades-docker-and-home-assistant).

## Not yet supported

- **Ingress** (opening fi-fore inside the Home Assistant sidebar). Use
  **Open Web UI**, which opens fi-fore on its own port.
- Home Assistant users are not fi-fore members: sign in with the member you
  created on `/setup`.
