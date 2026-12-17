# Infralynx project scope

The application provides inventory management, IP address planning and automation through an independent TypeScript web application, REST API and CLI. Its behavior is compared with the pinned upstream application using isolated synthetic data. The alpha series supports evaluation. Production adoption requires a separate review of migration, access control, performance and recovery.

Node.js 24, PostgreSQL and Valkey run independently of any reference checkout. For the design and test plan, see the [architecture](../ARCHITECTURE.md), [conversion report](../CONVERSION_REPORT.md), [feature matrix](../FEATURE_PARITY.md) and [verification history](../TEST_RESULTS.md).
