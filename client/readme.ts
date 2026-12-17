import { h, screen, icon } from "./common.js";

/** In-product help follows the active origin, including private test servers. */
export function readme() {
  screen(
    "README",
    h`<article id="readme" class="card">
<div class="card-body">
<h2>Infralynx</h2><p>Manage physical inventory and address space. This test release uses a separate PostgreSQL database and Valkey for sign-in sessions. Use synthetic records while evaluating it.</p>
<h3>Explore addresses</h3><p>Open the <a href="/">Dashboard</a> and choose an aggregate. Each cell represents an address or a contiguous group. Choose a prefix or range to see its contents. Select a populated cell to inspect its address and assignment.</p>
<h3>Import a device type</h3><ol><li>Go to <a href="/dcim/device-types/import/">Import device types</a> and choose Device Type Library.</li><li>Search by model or manufacturer. Load a definition, then choose Dry Run to review it.</li><li>Submit the definition and select the new type when you <a href="/dcim/devices/add/">create a device</a>.</li></ol>
<h3>Plan a change</h3><p>Operators can open <a href="/branches/">Branches</a>, choose a parent and work on an isolated inventory. Review the differences before merging to main. Use Return to main to leave the branch.</p>
<h3>Manage your installation</h3><p>Administrators can choose a display time zone, edit banners, set session duration, configure sign-in and manage branching from <a href="/admin/settings/display/">Settings</a>. Directory and OpenID Connect login require a configured HTTPS deployment.</p>
<a class="btn btn-primary" href="/">${icon("view-dashboard-outline")} Dashboard</a>
<a class="btn btn-outline-secondary" href="/api/schema/swagger-ui/">API explorer</a>
</div></article>`,
  );
}
