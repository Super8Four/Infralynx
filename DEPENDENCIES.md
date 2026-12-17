# Dependency evidence

Generated with node tools/inventory.ts. [Package graph](docs/inventory/packages.json) includes both upstream JavaScript workspaces, 503 Yarn Classic lock entries, selectors, integrity, optional and required edges, pinned Python inputs, build requirements, optional groups, library test requirements and installed target manifest details. Unresolved Yarn child selectors 0. [Static import graph](docs/inventory/imports.jsonl) links code, templates and browser assets.

## Runtime boundaries

NetBox 4.7.7 declares Python 3.12–3.14, PostgreSQL 15+ and Redis 6.0+ in docs/installation/index.md. Gunicorn or uWSGI serves Django behind an HTTP proxy. A separate django-rq worker processes queues. Redis has separate cache and task settings including Sentinel options. Native Python builds rely on the psycopg C extension and PostgreSQL libraries. The Node build excludes Python.

## Source Python packages

Direct list from requirements.txt. Additional test pins are coverage==7.16.0, dulwich==1.2.14, tblib==3.2.2. The pyproject.toml file adds build, development and optional groups including LDAP, SAML, Sentry, Swift, S3, Git and proprietary opt-in plugins. The source does not lock transitive Python dependencies. Platform-specific Python resolution and license review remain outstanding. A dash means no equivalent has been established. Named substitutions describe roles only. See the feature matrix for evidence.

| Upstream pin | Required behavior | Target component or disposition |
|---|---|---|
| colorama==0.4.6 | Terminal colors | — |
| Django==6.1.4 | Web framework, sessions, ORM and management | Fastify, @fastify/cookie, pg and TypeScript, partial |
| django-cors-headers==4.9.0 | CORS | — |
| django-debug-toolbar==9.0.0 | Debug toolbar | — |
| django-filter==26.2 | Query filtering | TypeScript filters, partial |
| django-htmx==1.29.0 | HTMX handling | — |
| django-mptt==0.18.0 | Legacy tree compatibility | — |
| django-pgware==1.0.0 | Advisory locks | pg with advisory SQL where implemented |
| django-prometheus==2.4.0 | Metrics | — |
| django-redis==7.0.0 | Cache | redis client, partial |
| django-rich==2.2.0 | Terminal rendering | — |
| django-rq==4.2.0 | Background jobs | — |
| django-storages==1.14.6 | External storage | — |
| django-tables2==3.0.1 | Tables | TypeScript UI, partial |
| django-taggit==7.0.0 | Tags | — |
| django-timezone-field==7.2.2 | Timezone fields | — |
| djangorestframework==3.18.3 | REST API | Fastify routes and input validation, partial |
| drf-spectacular==0.30.0 | OpenAPI generation | Pinned static contract reference |
| drf-spectacular-sidecar==2026.10.1 | API browser assets | — |
| feedparser==6.0.14 | RSS feeds | — |
| gunicorn==27.0.1 | WSGI server | Node HTTP through Fastify, different server contract |
| Jinja2==3.1.6 | Template rendering | — |
| jsonschema==4.26.0 | JSON schema validation | ajv with ajv-formats |
| Markdown==3.11.4 | Rendered markup | — |
| mkdocs==1.6.1 | Documentation build | — |
| mkdocstrings==1.0.8 | Reference generation | — |
| mkdocstrings-python==2.0.11 | Python reference handler | — |
| netaddr==1.3.0 | IP addresses and networks | ipaddr.js, partial |
| nh3==0.3.8 | HTML sanitization | — |
| Pillow==13.0.0 | Images | — |
| psycopg[c,pool]==3.3.9 | PostgreSQL connection pool | pg |
| pymdown-extensions==12.1 | Documentation extensions | — |
| PyYAML==6.0.4 | YAML input and output | yaml, loader behavior needs comparison |
| redis==8.2.0 | Redis protocol | redis |
| requests==2.34.2 | HTTP requests | Node fetch available, workflows unverified |
| rq==2.12.0 | Queue execution | — |
| social-auth-app-django==6.1.0 | Social auth integration | — |
| social-auth-core==5.2.0 | Identity providers | — |
| sorl-thumbnail==13.5.0 | Image derivatives | — |
| strawberry-graphql==0.341.2 | GraphQL engine | — |
| strawberry-graphql-django==0.96.3 | GraphQL ORM integration | — |
| svgwrite==1.4.3 | Rack elevation SVG | — |
| tablib==3.10.0 | Tabular data | — |
| tzdata==2026.6 | IANA timezone data | Node ICU available, version unverified |
| zensical==0.1.3 | Documentation build | — |

## Upstream browser workspaces

The netbox/project-static and netbox-graphiql manifest versions are 4.6.2 and 4.6.2. The application version comes from netbox/release.yaml. The bundle.cjs script compiles TypeScript and Sass with esbuild and prepares GraphiQL assets. Static CSS reuse does not port event handlers or bundling. See [asset notices](public/licenses/README.txt).

| Workspace | Package | Constraint | Usage |
|---|---|---|---|
| netbox | @mdi/font | 7.4.47 | dependencies |
| netbox | @popperjs/core | 2.11.8 | dependencies |
| netbox | @tabler/core | 1.4.0 | dependencies |
| netbox | bootstrap | 5.3.9 | dependencies |
| netbox | clipboard | 2.0.11 | dependencies |
| netbox | flatpickr | 4.6.13 | dependencies |
| netbox | gridstack | 14.1.1 | dependencies |
| netbox | htmx.org | 2.0.11 | dependencies |
| netbox | query-string | 9.5.1 | dependencies |
| netbox | sass | 1.108.2 | dependencies |
| netbox | tom-select | 2.7.0 | dependencies |
| netbox | typeface-inter | 3.18.1 | dependencies |
| netbox | typeface-roboto-mono | 1.1.13 | dependencies |
| netbox | @eslint/compat | ^2.1.0 | devDependencies |
| netbox | @eslint/eslintrc | ^3.3.6 | devDependencies |
| netbox | @eslint/js | ^9.39.2 | devDependencies |
| netbox | @types/bootstrap | 5.2.11 | devDependencies |
| netbox | @types/cookie | ^1.0.0 | devDependencies |
| netbox | @types/node | ^24.19.4 | devDependencies |
| netbox | @typescript-eslint/eslint-plugin | ^8.75.0 | devDependencies |
| netbox | @typescript-eslint/parser | ^8.75.0 | devDependencies |
| netbox | esbuild | ^0.28.2 | devDependencies |
| netbox | esbuild-sass-plugin | ^3.7.0 | devDependencies |
| netbox | eslint | ^10.16.0 | devDependencies |
| netbox | eslint-config-prettier | ^10.2.0 | devDependencies |
| netbox | eslint-import-resolver-typescript | ^4.4.6 | devDependencies |
| netbox | eslint-plugin-import | ^2.32.0 | devDependencies |
| netbox | eslint-plugin-prettier | ^5.5.7 | devDependencies |
| netbox | globals | ^17.15.0 | devDependencies |
| netbox | prettier | ^3.10.2 | devDependencies |
| netbox | typescript | ^5.9.3 | devDependencies |
| netbox-graphiql | @graphiql/plugin-explorer | 4.0.6 | dependencies |
| netbox-graphiql | graphiql | 4.1.2 | dependencies |
| netbox-graphiql | graphql | 16.12.0 | dependencies |
| netbox-graphiql | js-cookie | 3.0.8 | dependencies |
| netbox-graphiql | react | 18.3.1 | dependencies |
| netbox-graphiql | react-dom | 18.3.1 | dependencies |

## Target Node packages

The authoritative target dependency graph is [pnpm-lock.yaml](pnpm-lock.yaml). Use pnpm install --frozen-lockfile with the declared Node and package manager versions. Installed version and declared license below come from local package manifests when present. This is independent of any vulnerability scan.

| Package | Scope | Requested | Installed | Manifest license |
|---|---|---|---|---|
| @fastify/cookie | dependencies | 11.1.5 | 11.1.5 | MIT |
| @fastify/static | dependencies | 11.0.0 | 11.0.0 | MIT |
| ajv | dependencies | 8.20.0 | 8.20.0 | MIT |
| ajv-formats | dependencies | 3.0.1 | 3.0.1 | MIT |
| fastify | dependencies | 5.12.9 | 5.12.9 | MIT |
| ipaddr.js | dependencies | 2.5.0 | 2.5.0 | MIT |
| ldapts | dependencies | 9.3.6 | 9.3.6 | MIT |
| openid-client | dependencies | 6.9.1 | 6.9.1 | MIT |
| pg | dependencies | 8.23.1 | 8.23.1 | MIT |
| redis | dependencies | 6.4.0 | 6.4.0 | MIT |
| yaml | dependencies | 2.9.1 | 2.9.1 | ISC |
| @biomejs/biome | devDependencies | 2.6.11 | 2.6.11 | MIT OR Apache-2.0 |
| @types/jsdom | devDependencies | 30.0.0 | 30.0.0 | MIT |
| @types/node | devDependencies | ^24.0.0 | 24.19.5 | MIT |
| @types/pg | devDependencies | 8.23.1 | 8.23.1 | MIT |
| @types/pngjs | devDependencies | 6.0.5 | 6.0.5 | MIT |
| jsdom | devDependencies | 31.3.0 | 31.3.0 | MIT |
| playwright-core | devDependencies | 1.66.0 | 1.66.0 | Apache-2.0 |
| pngjs | devDependencies | 7.0.0 | 7.0.0 | MIT |
| prettier | devDependencies | 3.10.3 | 3.10.3 | MIT |
| typescript | devDependencies | 7.0.2 | 7.0.2 | Apache-2.0 |

## Attribution

NetBox is Apache-2.0 with a DigitalOcean notice. Preserve LICENSE and NOTICE, original notices and modification history. The device type library declares CC0 1.0 in LICENSE.txt, copied to licenses/devicetype-library-CC0.txt. Third-party fonts, icons and styles have their own notices. Check all actual redistributions, trademarks, native dependencies and optional plugin rights before release.

## Alpha.8 additions

The tar-stream package and Node zlib stream device-library imports and archive exports. The generated map uses Natural Earth public-domain data. See [map inputs](docs/SITE_MAP.md).
