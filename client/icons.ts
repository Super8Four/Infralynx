import { h } from "./common.js";

// Optically aligned strokes on a shared 24-unit grid keep the navigation
// legible on compact screens. All names come from the local menu catalog.
const paths: Record<string, string> = {
  Dashboard: "M3 3h7v10H3zM14 3h7v6h-7zM3 17h7v4H3zM14 13h7v8h-7z",
  Organization:
    "M3 21V6l10-3v18M13 9h8v12H3M7 9h2M7 13h2M7 17h2M17 13h1M17 17h1",
  Racks: "M5 3h14v18H5zM5 9h14M5 15h14M8 6h1M8 12h1M8 18h1",
  Devices: "M3 4h18v6H3zM3 14h18v6H3zM7 7h.1M7 17h.1M16 7h2M16 17h2",
  Connections:
    "M4 3v4M9 3v4M2 7h9v2a4.5 4.5 0 0 1-9 0ZM6.5 14v3c0 5 11 5 11 0v-3M15 3v4M20 3v4M13 7h9v2a4.5 4.5 0 0 1-9 0Z",
  Wireless: "M2 8Q12-1 22 8M5 12Q12 5 19 12M8 16Q12 12 16 16M12 20h.01",
  IPAM: "M9 3h6v5H9zM2 16h7v5H2zM15 16h7v5h-7zM12 8v4M5.5 16v-4h13v4",
  VPN: "M12 2 3 6v5c0 5 4 9 9 11 5-2 9-6 9-11V6zM8 12l3 3 5-6",
  Virtualization: "M3 4h18v13H3zM12 17v4M8 21h8M9 8h6v5H9z",
  Circuits: "M2 5h5v5H2zM17 14h5v5h-5zM7 7.5h6a4 4 0 0 1 4 4V14M2 17h8l2-2",
  Power: "M14 2 4 14h7l-1 8 10-13h-7z",
  Cooling:
    "M12 2v20M3 7l18 10M3 17 21 7M9 4l3 3 3-3M9 20l3-3 3 3M3 10l4-1-1-4M3 14l4 1-1 4M21 10l-4-1 1-4M21 14l-4 1 1 4",
  Provisioning: "M5 3h10l4 4v14H5zM14 3v5h5M9 12h6M9 16h5",
  Customization:
    "M3 6h5m4 0h9M3 12h11m4 0h3M3 18h3m4 0h11M8 4h4v4H8zM14 10h4v4h-4zM6 16h4v4H6z",
  Operations: "M2 12h5l3-8 4 16 3-8h5",
  Admin:
    "M16 21v-2a6.5 5 0 0 0-13 0v2M13 7a3.5 3.5 0 1 1-7 0 3.5 3.5 0 1 1 7 0M17 4q6 3 0 7M18 15q4 1 3 6",
  Settings: "M4 5h16v14H4zM8 9h8M8 14h4M15 14h1",
};
export function navigationIcon(label: string) {
  return h`<svg class="lynx-nav-icon" viewBox="0 0 24 24" width="19" height="19" aria-hidden="true" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" fill="none"><path d="${paths[label] ?? paths.Operations}"></path></svg>`;
}
