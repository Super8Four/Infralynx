import {
  $,
  h,
  icon,
  mount,
  notify,
  request,
  screen,
  submit,
} from "./common.js";

export const settingsPath = "/admin/settings/";
export const settingsPages = [
  { id: "display", label: "Display" },
  { id: "inventory", label: "Inventory" },
  { id: "branching", label: "Branching" },
  { id: "sessions", label: "Sessions" },
  { id: "banners", label: "Banners" },
  { id: "sign-in-method", label: "Sign-in method" },
  { id: "registries", label: "Registries" },
  { id: "device-library", label: "Device library" },
] as const;
type SettingsPage = (typeof settingsPages)[number];
type SettingsFormPage = Exclude<
  SettingsPage,
  { id: "registries" | "device-library" }
>;
export function settingsHref(page: SettingsPage) {
  return settingsPath + page.id + "/";
}
export function settingsPage(path: string) {
  return path === settingsPath
    ? settingsPages[0]
    : settingsPages.find((page) => path === settingsHref(page));
}

const formats = ["YYYY-MM-DD", "MM/DD/YYYY", "DD/MM/YYYY"] as const;
interface SharedSettings {
  PAGINATE_COUNT: number;
  MAX_PAGE_SIZE: number;
  BANNER_TOP: string;
  BANNER_BOTTOM: string;
  BANNER_LOGIN: string;
  MAINTENANCE_MODE: boolean;
  TIME_ZONE: string;
  DATE_FORMAT: (typeof formats)[number];
  BRANCHING_ENABLED: boolean;
  AUTH_MODE: "local" | "ad" | "oidc";
}
interface Settings extends SharedSettings {
  BRANCH_MAX_DEPTH: number;
  SESSION_COOKIE_AGE: number;
  ENFORCE_GLOBAL_UNIQUE: boolean;
  AD_URL: string;
  AD_DOMAIN: string;
  AD_USERS: string[];
  OIDC_ISSUER: string;
  OIDC_CLIENT_ID: string;
  OIDC_SUBJECTS: string[];
}
export type Preferences = Partial<SharedSettings>;
const settingsApi = "/api/settings/";
export function preferences() {
  return request<Preferences>("/api/preferences/");
}

export function loginBanner(text?: string) {
  if (!text) return;
  const note = document.createElement("div");
  note.id = "banner-login";
  note.className = "alert alert-info message text-break mb-3";
  note.setAttribute("role", "note");
  note.textContent = text;
  $("#errors").before(note);
}

function calendarDay(
  year: string,
  month: string,
  day: string,
  prefs: Preferences,
) {
  return (prefs.DATE_FORMAT || formats[0])
    .replace("YYYY", year)
    .replace("MM", month)
    .replace("DD", day);
}
let lastFormatter: { zone: string; value: Intl.DateTimeFormat } | undefined;
export function formatTimestamp(date: Date, prefs: Preferences) {
  let zone = prefs.TIME_ZONE || "UTC";
  if (lastFormatter?.zone !== zone) {
    const create = (timeZone: string) =>
      new Intl.DateTimeFormat("en-US", {
        timeZone,
        hourCycle: "h23",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
      });
    try {
      lastFormatter = { zone, value: create(zone) };
    } catch {
      // A browser may have an older list of time zones than the server.
      zone = "UTC";
      lastFormatter = { zone, value: create(zone) };
    }
  }
  const parts = lastFormatter.value.formatToParts(date);
  const fields = Object.fromEntries(
    parts.map((part) => [part.type, part.value]),
  );
  const day = calendarDay(fields.year, fields.month, fields.day, prefs);
  return `${day} ${fields.hour}:${fields.minute}:${fields.second} ${zone}`;
}

export function timestamp(value: string, prefs: Preferences) {
  // A calendar date has no time zone and must retain its original day.
  const dateOnly = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return value;
  const text = dateOnly
    ? calendarDay(dateOnly[1], dateOnly[2], dateOnly[3], prefs)
    : formatTimestamp(date, prefs);
  return h`<time datetime="${value}">${text}</time>`;
}

export function applyPreferences(prefs: Preferences) {
  for (const [id, text] of [
    ["#banner-top", prefs.BANNER_TOP],
    ["#banner-bottom", prefs.BANNER_BOTTOM],
  ] as const) {
    const note = $(id);
    note.textContent = text ?? "";
    note.hidden = !text;
  }
  $("#maintenance-notice").hidden = !prefs.MAINTENANCE_MODE;
  const branches = document.getElementById("branch-menu");
  if (branches) {
    const active = /^\/branches(?:\/|$)/.test(location.pathname);
    branches.hidden = !prefs.BRANCHING_ENABLED;
    branches.classList.toggle("active", active);
    mount(
      branches,
      prefs.BRANCHING_ENABLED
        ? h`<a class="nav-link" href="/branches/" aria-current="${active ? "page" : "false"}">
        <span class="nav-link-icon">${icon("source-branch")}</span>
        <span class="nav-link-title">Branches</span></a>`
        : "",
    );
  }
  for (const actions of document.querySelectorAll<HTMLElement>(
    "#sidebar-menu .dropdown-item-buttons",
  )) {
    actions.hidden = Boolean(prefs.MAINTENANCE_MODE);
  }
  const time = $<HTMLTimeElement>("#footer-time");
  const now = new Date();
  time.dateTime = now.toISOString();
  time.textContent = formatTimestamp(now, prefs);
}

function numberField(
  key:
    | "BRANCH_MAX_DEPTH"
    | "PAGINATE_COUNT"
    | "MAX_PAGE_SIZE"
    | "SESSION_COOKIE_AGE",
  label: string,
  hint: string,
  min: number,
  max: number,
) {
  return h`<div class="mb-3"><label class="form-label" for="${key}">${label}</label>
    <input type="number" inputmode="numeric" class="form-control" id="${key}" name="${key}"
      min="${min}" max="${max}" step="1" required aria-describedby="${key}-hint">
    <div class="form-text" id="${key}-hint">${hint}</div>
  </div>`;
}
function toggle(
  key: "MAINTENANCE_MODE" | "ENFORCE_GLOBAL_UNIQUE" | "BRANCHING_ENABLED",
  label: string,
  hint: string,
) {
  return h`<div class="form-check form-switch mb-3">
    <input class="form-check-input" type="checkbox" role="switch" name="${key}" id="${key}" aria-describedby="${key}-hint">
    <label class="form-check-label fw-semibold" for="${key}">${label}</label>
    <div class="form-text" id="${key}-hint">${hint}</div>
  </div>`;
}
function banner(
  key: "BANNER_TOP" | "BANNER_BOTTOM" | "BANNER_LOGIN",
  label: string,
  hint: string,
) {
  return h`<div class="mb-3"><label class="form-label" for="${key}">${label}</label>
    <textarea class="form-control" id="${key}" name="${key}" rows="3" maxlength="2000" aria-describedby="${key}-hint"></textarea>
    <div class="form-text" id="${key}-hint">${hint}</div>
  </div>`;
}
function group(label: string, glyph: string, content: unknown) {
  return h`<fieldset class="card border p-0 mb-3">
    <legend class="card-header fs-3 fw-semibold d-block mb-0" style="background: var(--salty); color: white">${icon(glyph)} ${label}</legend>
    <div class="card-body p-3">${content}</div>
  </fieldset>`;
}

function authentication() {
  return group(
    "Authentication",
    "shield-account-outline",
    h`
    <label class="form-label" for="AUTH_MODE">Sign-in method</label>
    <select class="form-select" id="AUTH_MODE" name="AUTH_MODE" aria-describedby="auth-hint">
      <option value="local">Local accounts only</option>
      <option value="ad">Active Directory and local accounts</option>
      <option value="oidc">OpenID Connect (SSO) and local accounts</option>
    </select>
    <p class="form-text" id="auth-hint">Use HTTPS for sign-in. External accounts have read-only access. Local accounts remain available.</p>
    <fieldset id="ad-settings" class="border-0 p-0 m-0" hidden disabled>
      <legend class="fs-4 fw-semibold">Active Directory</legend>
      <label class="form-label" for="AD_URL">Directory URL</label>
      <input class="form-control" type="url" id="AD_URL" name="AD_URL" required maxlength="2048" pattern="ldaps://.+" placeholder="ldaps://directory.example.com" aria-describedby="ad-url-hint">
      <div id="ad-url-hint" class="form-text mb-3">LDAPS only. Enter the host and optional port without credentials or a path.</div>
      <label class="form-label" for="AD_DOMAIN">Domain</label>
      <input class="form-control mb-3" id="AD_DOMAIN" name="AD_DOMAIN" maxlength="253" placeholder="example.com" required>
      <label class="form-label" for="AD_USERS">Allowed usernames</label>
      <textarea class="form-control" rows="4" id="AD_USERS" name="AD_USERS" required spellcheck="false" aria-describedby="ad-users-hint"></textarea>
      <div id="ad-users-hint" class="form-text">Enter one username per line without the domain. Only listed users can sign in through Active Directory.</div>
    </fieldset>
    <fieldset id="oidc-settings" class="border-0 p-0 m-0" hidden disabled>
      <legend class="fs-4 fw-semibold">OpenID Connect</legend>
      <label class="form-label" for="OIDC_ISSUER">Issuer URL</label>
      <input class="form-control" type="url" id="OIDC_ISSUER" name="OIDC_ISSUER" required maxlength="2048" pattern="https://.+" placeholder="https://identity.example.com" aria-describedby="oidc-issuer-hint">
      <div class="form-text mb-3" id="oidc-issuer-hint">Use the HTTPS issuer URL. Register <code>/auth/oidc/callback</code> on your public Infralynx origin as the redirect URI.</div>
      <label class="form-label" for="OIDC_CLIENT_ID">Client ID</label>
      <input class="form-control" id="OIDC_CLIENT_ID" name="OIDC_CLIENT_ID" required maxlength="255" aria-describedby="oidc-client-hint">
      <div class="form-text mb-3" id="oidc-client-hint">Supply the client secret in the deployment only. Never enter it here.</div>
      <label class="form-label" for="OIDC_SUBJECTS">Allowed subject identifiers</label>
      <textarea class="form-control" rows="4" id="OIDC_SUBJECTS" name="OIDC_SUBJECTS" required spellcheck="false" aria-describedby="oidc-subjects-hint"></textarea>
      <div class="form-text" id="oidc-subjects-hint">Enter one stable <code>sub</code> value per line. Only listed subjects can sign in through SSO.</div>
    </fieldset>
  `,
  );
}

function sectionFields(page: SettingsFormPage) {
  switch (page.id) {
    case "display":
      return group(
        "Lists and dates",
        "monitor",
        h`
          <div class="row">
            <div class="col-sm-6">${numberField("PAGINATE_COUNT", "Rows per page", "Default for inventory lists.", 1, 1000)}</div>
            <div class="col-sm-6">${numberField("MAX_PAGE_SIZE", "Maximum page size", "Limit for lists and REST API responses.", 1, 1000)}</div>
          </div>
          <div class="row">
            <div class="col-sm-6 mb-3">
              <label for="TIME_ZONE" class="form-label">Time zone</label>
              <label class="visually-hidden" for="zone-filter">Filter time zones</label>
              <input type="search" id="zone-filter" class="form-control mb-1" aria-controls="TIME_ZONE" placeholder="Filter time zones">
              <select id="TIME_ZONE" name="TIME_ZONE" class="form-select" required aria-describedby="zone-help"></select>
              <div class="form-text" id="zone-help" role="status"></div>
            </div>
            <div class="col-sm-6 mb-3">
              <label for="DATE_FORMAT" class="form-label">Date format</label>
              <select id="DATE_FORMAT" name="DATE_FORMAT" class="form-select">${formats.map((f) => h`<option value="${f}">${f}</option>`)}</select>
            </div>
          </div>
          <div class="text-secondary">Date and time preview <output id="time-preview" for="TIME_ZONE DATE_FORMAT" class="d-block fw-semibold"></output></div>
        `,
      );
    case "inventory":
      return group("Inventory rules", "server", [
        toggle(
          "MAINTENANCE_MODE",
          "Maintenance mode",
          "Make inventory read-only. Administrators can still change these settings.",
        ),
        toggle(
          "ENFORCE_GLOBAL_UNIQUE",
          "Require unique global IP addresses",
          "Prevent duplicate IP addresses in the global routing table.",
        ),
      ]);
    case "branching":
      return group("Inventory branches", "source-branch", [
        toggle(
          "BRANCHING_ENABLED",
          "Enable branching",
          "Allow administrators to manage inventory branches from the sidebar.",
        ),

        numberField(
          "BRANCH_MAX_DEPTH",
          "Maximum branch depth",
          "Limit nested branches to 1–12 levels below main.",
          1,
          12,
        ),
      ]);
    case "sessions":
      return group(
        "Session lifetime",
        "clock-outline",
        numberField(
          "SESSION_COOKIE_AGE",
          "Session lifetime (seconds)",
          "Applies to new logins only. Enter 300 to 2,592,000 seconds.",
          300,
          2592000,
        ),
      );
    case "banners":
      return group(
        "Site messages",
        "message-text-outline",
        h`
          <p class="text-secondary">Banners display plain text. Leave a field blank to hide its banner.</p>
          ${banner("BANNER_LOGIN", "Login banner", "Visible before sign-in. Do not include confidential information.")}
          ${banner("BANNER_TOP", "Top banner", "Above the page content after sign-in.")}
          ${banner("BANNER_BOTTOM", "Bottom banner", "Above the page footer after sign-in.")}
        `,
      );
    case "sign-in-method":
      return authentication();
  }
}
function bindDisplay(zones: string[]) {
  const zone = $<HTMLSelectElement>("#TIME_ZONE");
  const zoneFilter = $<HTMLInputElement>("#zone-filter");
  const count = $<HTMLInputElement>("#PAGINATE_COUNT");
  const max = $<HTMLInputElement>("#MAX_PAGE_SIZE");
  const dateFormat = $<HTMLSelectElement>("#DATE_FORMAT");
  function renderZones(selected: string) {
    const term = zoneFilter.value.trim().toLowerCase().replaceAll(" ", "_");
    const matches = zones.filter((name) => name.toLowerCase().includes(term));
    const options = matches.includes(selected)
      ? matches
      : [selected, ...matches];
    mount(
      zone,
      options.map((name) => h`<option value="${name}">${name}</option>`),
    );
    zone.value = selected;
    $("#zone-help").textContent = !term
      ? "Filter by region or city, then choose a time zone."
      : matches.length
        ? `${matches.length} matching time ${matches.length === 1 ? "zone" : "zones"}. Choose from the list.`
        : "No matches. Your selection is unchanged.";
  }
  zoneFilter.oninput = () => renderZones(zone.value);
  zoneFilter.onkeydown = (event) => {
    if (event.key === "Enter") {
      event.preventDefault();
      zone.focus();
    }
  };
  zone.onchange = () => {
    zoneFilter.value = "";
    renderZones(zone.value);
  };

  return {
    reset(selected: string) {
      zoneFilter.value = "";
      renderZones(selected);
    },
    refresh() {
      count.setCustomValidity(
        count.valueAsNumber > max.valueAsNumber
          ? "Rows per page cannot exceed the maximum page size."
          : "",
      );
      zone.setCustomValidity(
        zones.includes(zone.value) ? "" : "Choose an available time zone.",
      );
      try {
        $("#time-preview").textContent = formatTimestamp(new Date(), {
          TIME_ZONE: zone.value,
          DATE_FORMAT: dateFormat.value as Settings["DATE_FORMAT"],
        });
      } catch {
        $("#time-preview").textContent = "Preview unavailable in this browser.";
      }
    },
  };
}
function refreshAuthentication() {
  const provider = $<HTMLSelectElement>("#AUTH_MODE");
  const ad = $<HTMLFieldSetElement>("#ad-settings");
  const oidc = $<HTMLFieldSetElement>("#oidc-settings");
  ad.disabled = ad.hidden = provider.value !== "ad";
  oidc.disabled = oidc.hidden = provider.value !== "oidc";
  if (provider.value !== "local") {
    const directory = provider.value === "ad";
    const address = $<HTMLInputElement>(directory ? "#AD_URL" : "#OIDC_ISSUER");
    const url = URL.canParse(address.value)
      ? new URL(address.value)
      : undefined;
    const invalid =
      !url?.hostname ||
      url.username ||
      url.password ||
      /[?#\\\s]/.test(address.value) ||
      (directory
        ? url.port === "0" || (url.pathname && url.pathname !== "/")
        : url.pathname.includes("/.well-known/"));
    address.setCustomValidity(
      invalid
        ? directory
          ? "Enter an LDAPS server URL without credentials, a path or a query."
          : "Enter an HTTPS issuer URL without credentials, a query or a fragment."
        : "",
    );
  }
}
export async function settings(
  page: SettingsFormPage,
  onSaved: (prefs: Preferences) => void = applyPreferences,
) {
  const response = await request<Settings & { timeZones: string[] }>(
    settingsApi,
  );
  let saved: Settings = response;
  screen(
    "Settings · " + page.label,
    h`<div class="row justify-content-center">
      <form id="settings-form" autocomplete="off" class="col-12 col-xl-10 col-xxl-8" data-settings-page="${page.id}">
        ${sectionFields(page)}
        <div id="settings-actions" class="card card-body d-flex flex-row flex-wrap align-items-center gap-2 p-3">
          <span id="settings-state" class="me-auto text-secondary" role="status"></span>
          <button type="button" class="btn btn-outline-secondary" id="settings-reset">Reset changes</button>
          <button type="submit" class="btn btn-primary" id="settings-save">${icon("content-save-outline")} Save settings</button>
        </div>
      </form></div>`,
  );
  const form = $<HTMLFormElement>("#settings-form");
  const save = $<HTMLButtonElement>("#settings-save");
  const reset = $<HTMLButtonElement>("#settings-reset");
  const display =
    page.id === "display"
      ? bindDisplay([
          ...new Set(["UTC", saved.TIME_ZONE, ...response.timeZones]),
        ])
      : undefined;
  const fields = [
    ...form.querySelectorAll<
      HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement
    >("input[name],select[name],textarea[name]"),
  ];

  function changes() {
    const delta: Record<string, Settings[keyof Settings]> = {};
    for (const control of fields) {
      if (control.closest("fieldset[disabled]")) continue;
      const name = control.name as keyof Settings;
      const previous = saved[name];
      if (Array.isArray(previous)) {
        const values = control.value
          .split("\n")
          .map((line) => line.trim())
          .filter(Boolean);
        control.setCustomValidity(
          values.length ? "" : "Enter at least one allowed account.",
        );
        if (values.join("\n") !== previous.join("\n")) delta[name] = values;
        continue;
      }
      const value =
        control.type === "checkbox" && "checked" in control
          ? control.checked
          : control.type === "number"
            ? Number(control.value)
            : control.value;
      // Textareas always return LF even when an API client submitted CRLF.
      const initial =
        control.type === "textarea" && typeof previous === "string"
          ? previous.replace(/\r\n?/g, "\n")
          : previous;
      if (value !== initial) delta[name] = value;
    }
    return delta;
  }

  function refresh() {
    if (page.id === "sign-in-method") refreshAuthentication();
    display?.refresh();
    const dirty = Object.keys(changes()).length > 0;
    $("#settings-state").textContent = dirty
      ? "Unsaved changes"
      : "No unsaved changes";
    reset.disabled = !dirty;
    save.disabled = !dirty;
  }
  function restore() {
    display?.reset(saved.TIME_ZONE);
    for (const control of fields) {
      const value = saved[control.name as keyof Settings];
      if (control.type === "checkbox" && "checked" in control)
        control.checked = Boolean(value);
      else
        control.value = Array.isArray(value) ? value.join("\n") : String(value);
    }
    refresh();
  }
  restore();
  form.oninput = refresh;
  form.onchange = refresh;
  reset.onclick = () => {
    restore();
    $("#errors").replaceChildren();
  };
  form.onsubmit = (event) => {
    event.preventDefault();
    if (!form.reportValidity()) return;
    const delta = changes();
    if (!Object.keys(delta).length) return;
    return submit(form, async () => {
      for (const control of fields) control.disabled = true;
      reset.disabled = true;
      try {
        saved = await request<Settings>(settingsApi, "PATCH", delta);
        restore();
        onSaved(saved);
        notify("Settings saved.", "success");
      } finally {
        for (const control of fields) control.disabled = false;
      }
    }).finally(refresh);
  };
}
