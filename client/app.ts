import { deviceRepos } from "./device-repos.js";
import { navigationIcon } from "./icons.js";
import type { Resource, User } from "./types.js";
// Browser layout and navigation adapted from upstream templates/base/layout.html.
import { menus } from "./meta.js";
import {
  $,
  getPref,
  setPref,
  h,
  icon,
  mount,
  page,
  screen,
  notify,
  submit,
  request,
  setBranchResolver,
} from "./common.js";
import { branchSession, branches } from "./branches.js";
import { list, detail } from "./inventory.js";
import { edit, remove, importTypes } from "./forms.js";
import { dashboard } from "./dashboard.js";
import { readme } from "./readme.js";
import { explorer, explorerPath } from "./explorer.js";
import {
  applyPreferences,
  loginBanner,
  type Preferences,
  preferences,
  settings,
  settingsHref,
  settingsPage,
  settingsPages,
  settingsPath,
} from "./settings.js";
import { registries } from "./registries.js";

function login(prefs: Preferences) {
  document.title = "Log In | Infralynx";
  $("#app").replaceChildren(
    $<HTMLTemplateElement>("#login").content.cloneNode(true),
  );
  const form = $<HTMLFormElement>("#app form");
  loginBanner(prefs.BANNER_LOGIN);
  const password = $<HTMLInputElement>("#id_password");
  const reveal = $<HTMLButtonElement>("#reveal-password");
  function setVisible(visible: boolean) {
    password.type = visible ? "text" : "password";
    reveal.setAttribute(
      "aria-label",
      visible ? "Hide password" : "Show password",
    );
    reveal.setAttribute("aria-pressed", String(visible));
  }
  reveal.onclick = () => setVisible(password.type === "password");
  const motion = $<HTMLButtonElement>("#sky-motion");
  function setPaused(paused: boolean) {
    $(".sign-in").classList.toggle("sky-paused", paused);
    motion.title = paused ? "Play animation" : "Pause animation";
    motion.setAttribute("aria-label", motion.title);
  }
  setPaused(getPref("infralynx:pause-sky", false));
  motion.onclick = () => {
    const paused = !$(".sign-in").classList.contains("sky-paused");
    setPaused(paused);
    setPref("infralynx:pause-sky", paused);
  };
  const options = document.createElement("div");
  if (prefs.AUTH_MODE === "ad") {
    mount(
      options,
      h`<div class="form-group mb-3">
      <label for="login-provider" class="form-label">Account type</label>
      <select id="login-provider" class="form-select" name="provider">
        <option value="local">Local account</option>
        <option value="ad" ${location.protocol === "https:" ? "" : h`disabled`}>Active Directory</option>
      </select>
      ${location.protocol === "https:" ? "" : h`<div class="form-text">Active Directory sign-in requires HTTPS.</div>`}
    </div>`,
    );
    form.prepend(options);
    const provider = $<HTMLSelectElement>("#login-provider");
    provider.onchange = () => {
      setVisible(false);
      password.value = "";
      $("#id_username").focus();
    };
    provider.focus();
  } else if (prefs.AUTH_MODE === "oidc") {
    const secure = location.protocol === "https:";
    mount(
      options,
      secure
        ? h`<a href="/auth/oidc/start" class="btn btn-primary w-100" id="login-sso">
        ${icon("login")} Sign in with SSO</a>
        <p class="text-center text-secondary my-3">Or use a local account</p>`
        : h`<p role="note" class="alert alert-warning">SSO requires HTTPS. You can still use a local account.</p>`,
    );
    form.before(options);
    $(secure ? "#login-sso" : "#id_username").focus();
  } else $("#id_username").focus();
  form.onsubmit = (event) => {
    event.preventDefault();
    setVisible(false);
    return submit(form, async () => {
      const provider =
        form.querySelector<HTMLSelectElement>("#login-provider")?.value ??
        "local";
      if (provider === "ad" && location.protocol !== "https:")
        throw new Error("Active Directory sign-in requires HTTPS.");
      await request("/login/", "POST", {
        ...Object.fromEntries(new FormData(form)),
        provider,
      });
      const next = new URLSearchParams(location.search).get("next");
      if (location.pathname === "/login/") {
        const url = new URL(next || "/", location.origin);
        location.replace(
          url.origin === location.origin && url.protocol === location.protocol
            ? url.href
            : "/",
        );
      } else location.reload();
    });
  };
}

function navigation(catalog: Resource[], user: User, current?: Resource) {
  const paths = new Set(catalog.map((r) => r.path));
  const blocks = menus.map((menu) => ({
    ...menu,
    groups: menu.groups
      .map((g) => ({
        ...g,
        links: g.links.filter(([path]) => paths.delete(path)),
      }))
      .filter((g) => g.links.length),
  }));
  // Additional collections (including component templates) lack menu entries
  // upstream but have their own collection and detail routes.
  for (const path of paths) {
    const [app] = path.split("/");
    const group = blocks.find(
      (b) =>
        b.label ===
        ({
          dcim: "Devices",
          ipam: "IPAM",
          extras: "Customization",
          core: "Operations",
        }[app] ?? "Admin"),
    );
    const title = path.endsWith("-templates") ? "Component Templates" : "Other";
    if (!group) continue;
    let section = group.groups.find((g) => g.title === title);
    if (!section) {
      section = { title, links: [] };
      group.groups.push(section);
    }
    const item = catalog.find((r) => r.path === path);
    if (item) section.links.push([path, item.name]);
  }
  return blocks
    .filter((menu) => menu.groups.length)
    .map(({ label, groups }, i) => {
      const active = groups.some((g) =>
        g.links.some(([path]) => path === current?.path),
      );
      return h`<li class="nav-item dropdown ${active ? "active" : ""}">
      <button type="button" class="nav-link dropdown-toggle ${active ? "show" : ""}" aria-expanded="${active}" aria-controls="nav-${i}" aria-label="${label}">
        <span class="nav-link-icon d-md-none d-lg-inline-block">${navigationIcon(label)}</span>
        <span class="nav-link-title">${label}</span>
      </button>
      <div class="dropdown-menu ${active ? "show" : ""}" id="nav-${i}">
        <div class="dropdown-menu-columns"><div class="dropdown-menu-column pb-2">
        ${groups.map(
          (
            group,
          ) => h`<div class="text-uppercase text-secondary fw-bold fs-5 ps-3 pt-3 pb-1">${group.title}</div>
          ${group.links.map(
            ([
              path,
              text,
            ]) => h`<div class="dropdown-item d-flex align-items-center justify-content-between ps-3 py-0 ${path === current?.path ? "active" : ""}">
            <a href="${page(path)}" class="d-inline-flex flex-fill py-1" aria-current="${path === current?.path ? "page" : "false"}">${text}</a>
            ${
              user.write
                ? h`<div class="dropdown-item-buttons d-inline-flex ms-1">
              <a href="${page(path)}add/" class="btn btn-sm btn-ghost btn-secondary px-2" title="Add" aria-label="Add ${text}">${icon("plus-thick")}</a>
              <a href="${page(path)}import/" class="btn btn-sm btn-ghost btn-secondary px-2" title="Import" aria-label="Import ${text}">${icon("upload")}</a>
            </div>`
                : ""
            }
          </div>`,
          )}`,
        )}
        </div></div>
      </div>
    </li>`;
    });
}
function settingsNavigation(path: string) {
  const current = settingsPage(path);
  return h`<li class="nav-item dropdown ${current ? "active" : ""}">
    <button id="settings-toggle" type="button" class="nav-link dropdown-toggle ${current ? "show" : ""}" aria-label="Settings" aria-controls="settings-menu" aria-expanded="${Boolean(current)}">
      <span class="nav-link-icon">${navigationIcon("Settings")}</span>
      <span class="nav-link-title">Settings</span>
    </button>
    <div id="settings-menu" class="dropdown-menu ${current ? "show" : ""}">
      <div class="dropdown-menu-columns"><div class="dropdown-menu-column py-2">
        ${settingsPages.map(
          (
            page,
          ) => h`<div class="dropdown-item d-flex align-items-center ps-3 py-0 ${current === page ? "active" : ""}">
          <a class="d-inline-flex flex-fill py-1" href="${settingsHref(page)}" aria-current="${current === page ? "page" : "false"}">${page.label}</a>
        </div>`,
        )}
      </div></div>
    </div>
  </li>`;
}
function layout(catalog: Resource[], user: User, current?: Resource) {
  const route = location.pathname.replace(/\/?$/, "/");
  const home = route === "/" || route === "/login/";
  const version = $<HTMLMetaElement>(
    'meta[name="application-version"]',
  ).content;
  const controls = h`<div class="d-flex ms-2">
    <button class="nav-link color-mode-toggle hide-theme-dark fs-2 p-0 text-secondary" title="Enable dark mode" aria-label="Enable dark mode">${icon("lightbulb")}</button>
    <button class="nav-link color-mode-toggle hide-theme-light fs-2 p-0 text-secondary" title="Enable light mode" aria-label="Enable light mode">${icon("lightbulb-on")}</button>
  </div>
  <div class="nav-item dropdown">
    <button class="nav-link d-flex lh-1 text-reset p-0 text-start account" aria-label="Open user menu" aria-expanded="false">
      <span class="d-block ps-2"><span class="d-block">${user.username}</span>
        <span class="d-block mt-1 small text-secondary">${user.write ? "Admin" : "User"}</span></span>
    </button>
    <div class="dropdown-menu dropdown-menu-end dropdown-menu-arrow">
      ${user.write ? h`<a class="dropdown-item" href="${settingsPath}">${icon("cog-outline")} Settings</a>` : ""}
      <button type="button" class="dropdown-item logout">${icon("logout-variant")} Log Out</button>
    </div>
  </div>`;
  const search = h`<form action="/search/" method="get" autocomplete="off">
    <div class="input-icon"><span class="input-icon-addon">${icon("magnify")}</span>
      <input type="search" name="q" class="form-control" placeholder="Search…" aria-label="Search Infralynx" required>
    </div></form>`;
  mount(
    $("#app"),
    h`<div class="page">
    <a class="visually-hidden-focusable" href="#page-content">Skip to content</a>
    <aside class="navbar navbar-vertical navbar-expand-lg d-print-none">
      <div class="container-fluid">
        <button class="navbar-toggler" type="button" aria-controls="sidebar-menu" aria-expanded="false" aria-label="Toggle navigation">
          <span class="navbar-toggler-icon"></span>
        </button>
        <h1 class="navbar-brand pb-0">
          <a class="lynx-brand" href="/">
            <picture>
              <source media="(max-width: 991.98px)" srcset="/static/wordmark.svg?v=${version}" width="342" height="112">
              <img src="/static/infralynx-type-dark.svg" width="342" height="138" alt="">
            </picture>
            <span class="visually-hidden">Infralynx</span>
          </a>
        </h1>
        <div class="navbar-nav flex-row align-items-center d-lg-none">${controls}</div>
        <nav class="collapse navbar-collapse" id="sidebar-menu" aria-label="Navigation">
          <ul class="navbar-nav pt-lg-2">
            <li class="nav-item d-block d-lg-none mb-1 mt-2">${search}</li>
            <li class="nav-item ${home ? "active" : ""}">
              <a id="dashboard-link" class="nav-link" href="/" aria-current="${home ? "page" : "false"}">
                <span class="nav-link-icon">${navigationIcon("Dashboard")}</span>
                <span class="nav-link-title">Dashboard</span>
              </a>
            </li>
            ${navigation(catalog, user, current)}
            ${user.write ? h`<li id="branch-menu" class="nav-item" hidden></li>` : ""}
            ${user.write ? settingsNavigation(route) : ""}
          </ul>
          <div class="text-muted text-center fs-5 my-3 px-3" id="app-version">Infralynx ${version}</div>
        </nav>
      </div>
    </aside>
    <header class="navbar navbar-expand-md sticky-top d-none d-lg-flex d-print-none">
      <div class="container-fluid">
        <div class="navbar-nav flex-row align-items-center order-md-last">${controls}</div>
        <div class="collapse navbar-collapse" id="navbar-menu">${search}</div>
      </div>
    </header>
    <div class="page-wrapper">
      <div id="branch-banner" class="alert alert-warning mx-3 mt-3 mb-0" role="status" hidden></div>
      <div id="banner-top" class="alert alert-info message text-break mx-3 mt-3 mb-0" role="note" hidden></div>
      <div id="maintenance-notice" class="alert alert-warning mx-3 mt-3 mb-0" role="status" hidden>
        ${icon("wrench")} Maintenance mode is on. Inventory is read-only. Administrators can still change settings.
      </div>
      <main id="page-content" tabindex="-1"><div class="p-3" id="errors"></div><div class="mx-3 spinner-border text-primary" role="status"><span class="visually-hidden">Loading…</span></div></main>
      <div id="banner-bottom" class="alert alert-info message text-break mx-3 mt-3 mb-0" role="note" hidden></div>
      <footer class="footer footer-transparent d-print-none py-2">
        <div class="container-fluid d-flex justify-content-between align-items-center">
          <ul class="list-inline mb-0 fs-2"><li class="list-inline-item">
            <a href="/api/" class="link-secondary" aria-label="REST API" title="REST API">${icon("cloud-braces")}</a>
          </li><li class="list-inline-item">
            <a href="${explorerPath}" class="link-secondary" aria-label="REST API explorer" title="REST API explorer">${icon("book-open-page-variant")}</a>
          </li><li class="list-inline-item">
            <a id="readme-link" href="/readme/" class="link-secondary" aria-label="README" title="README">${icon("book-open-variant")}</a>
          </li></ul>
          <div class="maker"><span>Infralynx by</span><img src="/static/n8e3t4.png" alt="N8E3T4" width="90" height="24"></div>
          <ul class="list-inline list-inline-dots fs-5 mb-0" id="footer-stamp">
            <li class="list-inline-item"><time id="footer-time"></time></li>
            <li class="list-inline-item">${location.hostname}</li>
          </ul>
        </div>
      </footer>
    </div>
  </div>`,
  );
  for (const button of document.querySelectorAll<HTMLButtonElement>(
    "button[aria-controls]",
  )) {
    const panel = document.getElementById(
      button.getAttribute("aria-controls") ?? "",
    );
    if (!panel) continue;
    button.onclick = () => {
      const expanded = panel.classList.toggle("show");
      button.setAttribute("aria-expanded", String(expanded));
      button.classList.toggle("show", expanded);
    };
  }
  document.addEventListener("keydown", (event) => {
    if (
      event.key !== "/" ||
      (event.target as Element | null)?.matches?.(
        "input, textarea, select, [contenteditable]",
      ) ||
      document.querySelector("dialog[open]")
    )
      return;
    event.preventDefault();
    const mobile = !window.matchMedia("(min-width: 992px)").matches;
    if (mobile && !$("#sidebar-menu").classList.contains("show"))
      $(".navbar-toggler").click();
    $(mobile ? 'aside input[name="q"]' : 'header input[name="q"]').focus();
  });
  const nav = $("aside");
  try {
    nav.scrollTop = Number(sessionStorage.getItem("infralynx-sidenav-scroll"));
    window.addEventListener("pagehide", () =>
      sessionStorage.setItem("infralynx-sidenav-scroll", String(nav.scrollTop)),
    );
  } catch {
    // The current selection still scrolls into view when storage is blocked.
  }
  if (window.matchMedia("(min-width: 992px)").matches)
    document
      .querySelector(".dropdown-item.active")
      ?.scrollIntoView?.({ block: "nearest" });
  for (const button of document.querySelectorAll<HTMLButtonElement>(
    ".color-mode-toggle",
  )) {
    button.onclick = () => {
      const root = document.documentElement;
      root.dataset.bsTheme = root.dataset.bsTheme === "dark" ? "light" : "dark";
      try {
        localStorage.setItem("infralynx-color-mode", root.dataset.bsTheme);
      } catch {
        notify("Your browser did not save this preference.", "warning");
      }
    };
  }
  for (const button of document.querySelectorAll<HTMLButtonElement>(
    ".account",
  )) {
    const menu = button.nextElementSibling;
    if (!menu) continue;
    const close = () => {
      menu.classList.remove("show");
      button.setAttribute("aria-expanded", "false");
    };
    button.onclick = () =>
      button.setAttribute(
        "aria-expanded",
        String(menu.classList.toggle("show")),
      );
    document.addEventListener("click", (event) => {
      if (!button.parentElement?.contains(event.target as Node)) close();
    });
    document.addEventListener("keydown", (event) => {
      if (
        event.key === "Escape" &&
        button.getAttribute("aria-expanded") === "true"
      ) {
        close();
        button.focus();
      }
    });
  }
  for (const button of document.querySelectorAll<HTMLButtonElement>(
    ".logout",
  )) {
    button.onclick = async () => {
      try {
        await request("/logout/", "POST", {});
        location.replace("/login/");
      } catch (error) {
        notify(error instanceof Error ? error.message : String(error));
      }
    };
  }
}

async function search(catalog: Resource[]) {
  const q = new URLSearchParams(location.search).get("q")?.trim() || "";
  document
    .querySelectorAll<HTMLInputElement>("form[action='/search/'] input")
    .forEach((input) => {
      input.value = q;
    });
  const { results } = q
    ? await request<{
        results: Array<{ path: string; display: string; id: number }>;
      }>("/api/search/?" + new URLSearchParams({ q, limit: "100" }))
    : { results: [] };
  const rows = results.map((row) => {
    const resource = catalog.find((r) => r.path === row.path);
    if (!resource) return "";
    return h`<tr><td>${resource.name}</td><td><a href="${page(row.path)}${row.id}/">${row.display}</a></td></tr>`;
  });
  screen(
    "Search",
    h`<div class="card table-responsive"><table class="table table-hover">
    <thead><tr><th>Type</th><th>Object</th></tr></thead>
    <tbody>${rows.length ? rows : h`<tr><td colspan="2" class="text-muted text-center">No results found.</td></tr>`}</tbody></table></div>`,
  );
}

export async function start() {
  setBranchResolver();
  let user: User;
  try {
    user = await request<User>("/api/auth/check/");
  } catch (error) {
    if (
      error instanceof Error &&
      "status" in error &&
      [401, 403].includes(Number(error.status))
    )
      return login(await preferences());
    throw error;
  }
  const [catalog, prefs] = await Promise.all([
    request<Resource[]>("/api/catalog/"),
    preferences(),
  ]);
  const route = location.pathname.replace(/\/?$/, "/");
  const resource = catalog.find((item) => route.startsWith(page(item.path)));
  const inventoryUser = prefs.MAINTENANCE_MODE
    ? { ...user, write: false }
    : user;
  layout(catalog, user, resource);
  function configure(values: Preferences) {
    applyPreferences(values);
    return branchSession(user, catalog, values);
  }
  const session = configure(prefs);
  if (route === "/branches/") return branches(session);
  const section = settingsPage(route);
  if (section) {
    if (!user.write)
      return screen(
        "Access denied",
        h`<p>Only administrators can change settings.</p><a href="/">Return home</a>`,
      );
    if (route === settingsPath)
      history.replaceState(
        null,
        "",
        settingsHref(section) + location.search + location.hash,
      );
    if (section.id === "device-library")
      return deviceRepos(inventoryUser.write, prefs);
    if (section.id === "registries") return registries(inventoryUser.write);
    return settings(section, configure);
  }
  if (route === "/" || route === "/login/")
    return dashboard(catalog, user, prefs);
  if (route === "/readme/") return readme();
  if (route === "/search/") return search(catalog);
  if (route === explorerPath) return explorer();
  if (resource) {
    const suffix = route.slice(page(resource.path).length);
    if (!suffix) return list(resource, inventoryUser, prefs);
    const match = /^(\d+)\/(edit\/|delete\/)?$/.exec(suffix);
    if (match && !match[2])
      return detail(resource, inventoryUser, match[1], catalog, prefs);
    if (
      prefs.MAINTENANCE_MODE &&
      (match?.[2] || suffix === "add/" || suffix === "import/")
    )
      return screen(
        "Inventory is read-only",
        h`<p>Changes are paused during maintenance.</p><a href="${page(resource.path)}">Return to ${resource.name}</a>`,
      );
    if (inventoryUser.write) {
      if (suffix === "add/") return edit(resource);
      if (suffix === "import/") return importTypes(resource);
      if (match?.[2] === "edit/") return edit(resource, match[1]);
      if (match?.[2] === "delete/") return remove(resource, match[1]);
    }
  }
  screen("Page Not Found", h`<a href="/">Return home</a>`);
}

if (typeof document !== "undefined")
  start().catch((error) => {
    if (document.querySelector("#page-content"))
      screen("Request failed", h`<a href="/">Return home</a>`);
    else
      mount(
        $("#app"),
        h`<div class="container container-tight py-4"><div id="errors"></div><a href="/">Retry</a></div>`,
      );
    notify(error.message);
  });
