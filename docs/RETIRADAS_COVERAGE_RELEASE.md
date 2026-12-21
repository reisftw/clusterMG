# Retiradas: coverage and recovery evidence

Scope: Retiradas CI only. Shared Mercado sources are measured without changing
their permissions, runtime or release. No Operacao, Lili, RH or database changes.
Product and release owners review the CI change. No deployment on push.

Vitest and Node 24 generate separate LCOV files on the same checkout. The API
reports cover the modules exercised in each suite, not all HTTP contracts.
Zero lines reported by an external scanner is not evidence of full coverage.
Keep the reports with the run and check the analyzed revision before release.
For CI ingestion, the project administrator must configure SONAR_TOKEN,
switch off automatic analysis for this project and set the repository
variable RETIRADAS_SONAR_CI=true. Check the scan log and new lines to cover
for that exact SHA. Until then, only LCOV generation is expected.

The CI rehearsal archive is not a deployable release. It contains no secrets
or dependency installation. Use the previous release manifest and checksums,
an isolated database and local fixtures. Keep publication blocked until
the official package, traffic switch, service recovery and independent
approvals are verified. Follow ROLLBACK.md for operator responsibilities.
