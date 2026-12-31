import { escapeHtml } from "../BaseView";

export interface HouseholdTimeZoneData {
  timeZone: string | null;
  zones: string[];
  processTimeZone: string;
  saved?: boolean;
  error?: string;
}

const SETTINGS_URL = "/api/time-zone";

function renderMessage(data: HouseholdTimeZoneData): string {
  if (data.error) {
    return `<div class="alert alert-error" role="alert">${escapeHtml(data.error)}</div>`;
  }
  if (data.saved) {
    return `<div class="alert alert-success" role="status" data-testid="time-zone-saved">Saved. Check-in and Home count today in it now.</div>`;
  }
  return "";
}

function option(value: string, label: string, selected: boolean): string {
  return `<option value="${escapeHtml(value)}"${selected ? " selected" : ""}>${escapeHtml(label)}</option>`;
}

function renderOptions(data: HouseholdTimeZoneData): string {
  // A stored alias the runtime lists under another name still shows as chosen.
  const zones = data.timeZone && !data.zones.includes(data.timeZone) ? [data.timeZone, ...data.zones] : data.zones;
  return [
    option("", `The server's zone (${data.processTimeZone})`, data.timeZone === null),
    ...zones.map((zone) => option(zone, zone, zone === data.timeZone)),
  ].join("");
}

export function renderHouseholdTimeZone(data: HouseholdTimeZoneData): string {
  return `
      <section class="setup-group" data-testid="household-time-zone">
        <h2>Household</h2>
        <p class="setup-description">Check-in and Home count today in this zone: which plan items are past due, the days left in the month, and the month they open on. Everyone in the household sees the same day.</p>
        ${renderMessage(data)}
        <form method="post" action="${SETTINGS_URL}" hx-post="${SETTINGS_URL}" hx-target="#main">
          <div class="form-group">
            <label class="form-label" for="household-time-zone">Household time zone</label>
            <select class="form-input" id="household-time-zone" name="time_zone" data-searchable data-testid="time-zone-select">
              ${renderOptions(data)}
            </select>
          </div>
          <button type="submit" class="btn btn-primary">Save</button>
        </form>
      </section>`;
}
