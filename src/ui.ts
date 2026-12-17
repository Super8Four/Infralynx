import { version } from "./version.ts";

// Adapted from NetBox v4.7.7 templates/base/base.html and templates/login.html.
// The HTML shell contains no per-user state or inline executable code.
export function render(): string {
  return `<!DOCTYPE html>
<html lang="en" data-bs-theme="dark">
  <head>
    <meta charset="UTF-8">
    <meta name="application-version" content="${version}">
    <meta name="viewport" content="initial-scale=1, maximum-scale=5, width=device-width, viewport-fit=cover">
    <title>Home | Infralynx</title>
    <script src="/static/mode.js"></script>
    <link rel="stylesheet" href="/static/infralynx-external.css">
    <link rel="stylesheet" href="/static/infralynx.css">
    <link rel="stylesheet" href="/static/ui.css">
    <link rel="stylesheet" href="/static/palette.css">
    <link rel="stylesheet" href="/static/workspace.css">
    <link rel="stylesheet" href="/static/identity.css">
    <link rel="stylesheet" href="/static/sites.css">
    <link rel="stylesheet" href="/static/device-repos.css">
    <link rel="stylesheet" href="/static/tag-picker.css">
    <link rel="stylesheet" href="/static/branch-history.css">
    <link rel="icon" type="image/svg+xml" href="/static/lynx.svg">
    <link rel="apple-touch-icon" href="/static/lynx.svg">
    <script type="module" src="/static/app.js"></script>
  </head>
  <body>
    <div id="app">
      <div class="page page-center align-items-center">
        <div class="spinner-border text-primary" role="status"><span class="visually-hidden">Loading…</span></div>
        <noscript>JavaScript is required to use Infralynx.</noscript>
      </div>
    </div>
    <template id="login">
      <main class="sign-in" aria-labelledby="signin-heading">
        <div class="ridge" aria-hidden="true">
          <img class="ridge-landscape" src="/static/ridgeline.png" alt="" fetchpriority="high" width="1672" height="941">
          <div class="sky"><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i></div>
        </div>
        <div class="signin-rail">
          <header class="lynx-brand"><img src="/static/lynx.svg" alt="" height="76" width="76"><img class="lynx-signature" src="/static/wordmark.svg" alt="Infralynx"></header>
          <section class="signin-fields">
            <h1 id="signin-heading">Welcome back<span aria-hidden="true">.</span></h1>
            <p class="signin-intro">Sign in to your Infralynx workspace.</p>
            <div id="errors" aria-live="polite"></div>
            <form action="/login/" method="post">
              <label for="id_username" class="form-label">Username</label>
              <div class="signin-input">
                <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="7" r="4"/><path d="M4 21v-2a6 6 0 0 1 6-6h4a6 6 0 0 1 6 6v2"/></svg>
                <input type="text" name="username" autofocus autocomplete="username" autocapitalize="none" spellcheck="false" required id="id_username" class="form-control" placeholder="Enter username">
              </div>
              <label for="id_password" class="form-label">Password</label>
              <div class="signin-input">
                <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="4" y="10" width="16" height="11" rx="3"/><path d="M7 10V7a5 5 0 0 1 10 0v3M12 15v2"/></svg>
                <input type="password" name="password" autocomplete="current-password" required id="id_password" class="form-control" placeholder="Enter password">
                <button id="reveal-password" type="button" aria-label="Show password" aria-controls="id_password" aria-pressed="false"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2 12Q12-3 22 12Q12 27 2 12Z"/><circle cx="12" cy="12" r="3"/><path class="eye-slash" d="M3 3 21 21"/></svg></button>
              </div>
              <button type="submit" class="btn btn-primary signin-submit w-100">Sign In<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 12h16m-7-7 7 7-7 7"/></svg></button>
            </form>
          </section>
          <footer class="maker"><span>Infralynx by</span><img src="/static/n8e3t4.png" alt="N8E3T4" width="104" height="28"></footer>
        </div>
        <button type="button" id="sky-motion" aria-label="Pause animation" title="Pause animation"><svg viewBox="0 0 24 24" aria-hidden="true"><path class="pause" d="M8 5v14m8-14v14"/><path class="play" d="m7 5 11 7-11 7Z"/></svg></button>
      </main>
    </template>
  </body>
</html>`;
}
