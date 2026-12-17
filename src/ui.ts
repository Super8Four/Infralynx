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
      <main class="page page-center">
        <div class="container container-tight py-4">
          <div class="text-center mb-4">
            <div class="lynx-brand"><img src="/static/lynx.svg" alt="" height="92" width="92"><img class="lynx-signature" src="/static/wordmark.svg" alt=""><span class="visually-hidden">Infralynx</span></div>
          </div>
          <div id="errors"></div>
          <div class="card card-md">
            <div class="card-body">
              <h2 class="text-center mb-4">Log In</h2>
              <form action="/login/" method="post">
                <div class="form-group mb-3">
                  <label for="id_username" class="form-label">Username</label>
                  <input type="text" name="username" autofocus autocomplete="username" required id="id_username" class="form-control">
                </div>
                <div class="form-group">
                  <label for="id_password" class="form-label">Password</label>
                  <input type="password" name="password" autocomplete="current-password" required id="id_password" class="form-control">
                </div>
                <div class="form-footer">
                  <button type="submit" class="btn btn-primary w-100">Sign In</button>
                </div>
              </form>
            </div>
          </div>
        </div>
      </main>
    </template>
  </body>
</html>`;
}
