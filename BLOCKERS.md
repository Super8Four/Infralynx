# Current limitations

The approved personal cluster is reachable. The upstream Python test job exhausted its own 1500 MiB memory allowance. Test discovery found 15,212 cases. A complete upstream run has no passing result. Other gaps are implementation work tracked in TASKS.md and FEATURE_PARITY.md. Credentials are excluded from all reports. No live migration or production rollout is authorized.

The K3s alpha service uses a temporary private port forward. Check its lifetime before a new test session. Deployment variables and secrets remain outside version control. The portable Compose path and live external authentication still require separate end-to-end runs.
