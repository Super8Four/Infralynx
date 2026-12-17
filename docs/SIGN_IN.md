# Sign-in options

**Settings → Sign-in method** selects local sign-in, Active Directory or OpenID Connect SSO. The default is local. The administrator can always choose local sign-in for recovery. Changing the selector never sends local credentials to an external provider.

The current home test URL uses HTTP. Keep it in local mode and use only its dedicated test credentials. An external deployment needs an HTTPS origin in `PUBLIC_URL`, secure cookies, matching Host, TLS termination and connectivity to the chosen service. Configure those outside the browser. No ingress, proxy, identity provider or directory was installed for this test.

For the local account, see [K3s password management](../INSTALL.md#view-or-change-the-local-administrator-password) or [changing the Compose password](PORTABLE.md#change-the-local-password). Local credentials are managed on the server.

## Active Directory

Choose the directory option. Enter an LDAPS address such as `ldaps://dc.example.test:636`, a DNS domain and one allowed username per line. The TLS certificate must match the host and chain to a trusted CA. A private CA can be mounted as a read-only PEM file with `NODE_EXTRA_CA_CERTS` set before startup. Keep certificate verification enabled.

The sign-in form takes a simple username and password. The server performs a direct user principal name bind using the configured domain and closes the connection. Existing directory accounts remain under directory administration. The first successful sign-in creates a corresponding read-only Infralynx account. The app cannot create users in the directory or alter passwords and group membership.

## OpenID Connect

Register a confidential web client for authorization code flow with S256 PKCE. Use the exact redirect URI `https://your-infralynx-host/auth/oidc/callback`, substituting the configured origin. Inject the client secret into the server as `OIDC_CLIENT_SECRET` through your deployment secret manager. Keep it out of Settings, source control and browser code.

Enter the HTTPS issuer, client ID and one approved stable subject identifier per line. Use the issuer itself, without the discovery document path. Subject matching is case-sensitive. The client requests the openid scope and verifies the issuer, state, nonce and signed ID token. A browser-bound flow expires after five minutes and is consumed once. Valkey stores the pending proof key. Tokens and directory passwords are excluded from the application database.

## Access and recovery

External sign-in creates read-only accounts keyed by provider, authority and subject. An external name matching a local account cannot inherit its privileges. Saving any authentication key invalidates prior external sessions, including pending SSO flows. Switching back to local leaves account metadata available for review. Removal at the identity provider alone may leave an existing session usable until expiry. Remove access in the Infralynx allowlist as well.

Use a dedicated test provider and a separate browser session to verify allowed and denied sign-in before rollout. Exercise sign-out and verify the local administrator can recover. The included protocol tests use isolated directory behavior and signed synthetic tokens. Real enterprise provider compatibility, directory writes, SAML and group-based permissions remain unverified or unsupported.
