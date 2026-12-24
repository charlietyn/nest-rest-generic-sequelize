# Security

## Reporting

Use the repository's GitHub **Security → Report a vulnerability** feature when
available. If private reporting is not enabled, contact the repository maintainer
privately through their GitHub profile before sharing details. Never put tokens,
customer data or an exploitable proof of concept in a public issue.

## Package and release controls

The npm allowlist contains compiled JavaScript/declarations, package metadata,
README, CHANGELOG and the existing MIT license. Source examples, tests, scripts,
environment files and graph artifacts are excluded. `check:package` rejects
unexpected files, missing entry points and common credential signatures; this is
a useful gate, not proof that every possible secret pattern is detectable.

Release requires a clean `main`, validation, an unused version/tag, npm identity
and a synchronized remote. No credentials are embedded in code or workflows.
GitHub CI does not publish. Protect `main` and review dependency lockfile changes.

## Application boundaries

- Configure authentication and tenant authorization in the consuming application.
  `RolesGuard` reads `request.user`; it does not authenticate users.
- `FIELDS_BY_ROLE` restricts writes, not reads, unless `fieldWriteMode` is `off`. List columns that must
  never be read in `HIDDEN`.
- Bodies are generic records. Validation runs only with a `RequestValidator` or in overridden handlers; refuse the
  scenarios it has no rules for.
- Set `filtering.maxPageSize` on public APIs: without it an unpaginated list or export answers every row.
- Relation routes never leave the parent of the URL. Two connections are two transactions: there is no distributed one.
- Install `RestExceptionFilter`. It keeps tables, constraints, values and SQL in the log; without it Nest answers its
  own 500.
- Names from a request are resolved against the metadata and quoted; values are bound. `test/contract/security.spec.ts`
  checks it.

## Dependencies

Run `npm run audit:dependencies`, `npm run test:dependencies` and
`npm run test:package` before releasing. Repository and mitigated consumer audits
reject every reported vulnerability, including moderate and low severity.
Transport errors and malformed audit responses also fail validation. JSON reports
are retained under `.artifacts/audit/` and uploaded by CI even when checks fail.

The repository pins `uuid@11.1.1` under Sequelize/ExcelJS, `unzipper@0.12.5` under ExcelJS and
`js-yaml@4.3.2` under `@istanbuljs/load-nyc-config`. It also pins patched `tar`, `glob` and
`minimatch` for development tools. Compatibility tests cover UUID v1/v4 defaults,
transaction commit/rollback, v3/v5/v6 buffer bounds, Excel extended conditional
formatting, and YAML configuration inheritance. Coverage runs exercise Jest.

Consumers must configure the UUID and unzipper overrides in their own root manifest, as shown
in README. Published library overrides are not inherited. A separate unmitigated
consumer probe reports only the known moderate
[UUID advisory](https://github.com/advisories/GHSA-w5hq-g745-h8pq) and its transitive
dependents; any other advisory or severity escalation fails. This probe is
upstream monitoring, not evidence of a clean default installation. Both supported
consumer configurations (without and with optional exports) must audit clean.

Review upstream adoption weekly through CI/Dependabot. Remove each override only
after an upstream update passes the same compatibility and consumer audits without
it. Until then, downstream root configuration remains required. See
`docs/PACKAGE-AUDIT.md` for the preparation audit and compatibility limits.
