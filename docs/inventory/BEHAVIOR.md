# NetBox Community 4.7.7 static baseline

Paths below refer to the NetBox Git tree. These are source-derived expectations. They still need runtime checks with isolated PostgreSQL and Redis, representative data, controlled identities and the same locale.

| Area | What to compare | Source |
|---|---|---|
| Boot | WSGI, settings resolution, management command dispatch, preconfiguration version, setup and 50-character secret generation | netbox/netbox/wsgi.py, settings_utils.py, cli.py, netbox/manage.py |
| Settings | Check explicit NETBOX_CONFIGURATION before installed-instance config. Require ALLOWED_HOSTS, REDIS and a secret of at least 50 characters. Support legacy DATABASE and modern DATABASES | netbox/netbox/settings.py |
| Dynamic settings | ConfigRevision values cached in Redis, thread-local request state, hard-coded settings before stored revision before defaults. A missing version key invalidates the cache | netbox/netbox/config/ |
| Data integrity | PostgreSQL ltree hierarchies, constraints, validators, model clean/save logic, signals, denormalized counters and advisory locks. Include deletes, concurrent changes and rollback | netbox/netbox/models/, netbox/dcim/models/, netbox/ipam/models/ |
| Auth | Session, object permissions, remote and LDAP users, social provider flows. The REST token prefix determines version. Compare source IP rules, disabled and expired tokens, maintenance and last use throttling | netbox/netbox/authentication/, netbox/netbox/api/authentication.py, netbox/users/models/ |
| API | Router roots sorted alphabetically. Collection PUT, PATCH and DELETE support bulk actions. Compare identifying attributes, view permissions for related references, response fields, errors and per-item outcomes | netbox/netbox/api/routers.py, serializers/, viewsets/, contrib/openapi.json |
| Pagination | Default 50, maximum 1000. Zero limit clamps to maximum unless disabled. Cursor start includes its lower bound and excludes offset or ordering. Count and previous become null. Next uses last PK plus one when page is full | netbox/netbox/api/pagination.py, netbox/netbox/config/parameters.py |
| GraphQL | Separate application query mixins, snake case field names, BigInt mappings, query optimizer, aliases, configurable depth and dynamically assembled plugin schema | netbox/netbox/graphql/schema.py, netbox/netbox/settings.py |
| Browser | URL mounts under BASE_PATH. Model view decorators generate object and collection actions. Model mixins add contacts, journal, changelog, jobs, image and sync tabs at runtime | netbox/netbox/urls.py, netbox/utilities/urls.py, netbox/netbox/models/features.py |
| UI state | Server-rendered Django forms, django-tables2 tables, HTMX fragments, translations, persisted preferences, dashboard layouts, themes, shortcuts, focus and browser state | netbox/templates/, netbox/project-static/src/, netbox/translations/ |
| Background work | Redis task and cache configuration differ. Check job lifecycle, failure handling, retries, schedules, housekeeping, async API responses, source sync, scripts and search updates | netbox/netbox/jobs.py, netbox/core/jobs.py, netbox/extras/jobs.py, netbox/netbox/search/jobs.py |
| Events | Follow mutation to signal, change log, event rules and queued webhook delivery. Check logging, disabled integrations and exception handling without sending external messages | netbox/netbox/signals.py, netbox/netbox/event_rules.py, netbox/extras/ |
| Import | buildschema renders a Jinja template using DCIM, wireless and weight choices. Validate library schema versions independently of NetBox model-level and object-permission checks | netbox/dcim/management/commands/buildschema.py, contrib/generated_schema.json |
| Plugins | Django application loading, request processors, navigation, serializer resolution, custom views, search, GraphQL extensions and plugin queues require individual review | netbox/netbox/plugins/, netbox/netbox/registry.py |
| Packaging | Compare upgrade shell script with experimental Python install mode, docs build, generated OpenAPI schema, static asset collection and service startup | upgrade.sh, pyproject.toml, contrib/, .github/workflows/ |

The source fixture credentials and localhost addresses in configuration_testing.py are unsuitable for a deployed instance. Use disposable test resources with separate secrets and storage. A matching response does not prove matching persistent side effects or safe schema migration.

