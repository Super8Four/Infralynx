// Start dark even on light desktops. Respect only an explicit app preference.
(() => {
  let mode: string | null = null;
  try {
    mode = localStorage.getItem("infralynx-color-mode");
  } catch {
    // Storage can be disabled independently of cookies.
  }
  document.documentElement.dataset.bsTheme = mode === "light" ? "light" : "dark";
})();
