# dsh-switchman Release Checklist (a Release triggers automatic publishing)

> Status: **ready to ship**. The release method matches opencode-switchman: publish a GitHub Release from the main branch and `publish.yml` completes the npm publish automatically (OIDC, tokenless), after approval of the `release-publish` environment (a required-reviewer gate; the approval can be sent through the API — see the release process in AGENTS.md).

## One-Time Setup (done by hand before the first release)

1. **npmjs.com Trusted Publisher**: npm account → package name `dsh-switchman` → Trusted Publishing; bind the repository `mrzturn/dsh-switchman`, the workflow `.github/workflows/publish.yml`, and the environment `release-publish` (the same OIDC scheme as opencode-switchman, no long-lived NPM_TOKEN).
2. **GitHub environment**: repo Settings → Environments → create `release-publish`; configure required reviewers (the release-approval gate) + the deployment branch rule `v*` (release runs carry refs/tags/*).
3. The workflow needs npm >= 11.5.1 (node 24 is already pinned).

## Completed Readiness Items (first verified 2026-10-01; re-verified against the 1.12.0 package on 2026-12-20)

- [x] Marketplace surface: icon.svg (517 B), locale/{en,zh}.json display meta, exports `./locale/*.json`, `dsh.manifestVersion: 1`, `engines.dsh: >=0.4.0-rc.1` (raised from `>=0.2.2-rc.1` in 1.12.0 and from `>=0.3.0-rc.5` in 1.18.0). DSH evaluates the range with prereleases included; an older runtime reports it as an unmet requirement and blocks installation and activation.
- [x] Dependencies: zero runtime `dependencies` — `@deepseek-ai/schemastery` is a `peerDependency` only (`^3.18.1`), satisfied from the host's own copy; the devDependencies (yaml, jsdom, react, react-dom, typescript) never ship.
- [x] Precise files enumeration: `npm pack --dry-run` = **82 files / ~645 kB packed / ~2.0 MB unpacked at 1.12.0 / zero node_modules** (includes the 11 README files in 11 languages, `host/`, and the 24 bundled skill files; skill-local dependencies install via setup.sh on first use and never ship; docs/ screenshots never ship, with a CI leak-prevention assertion).
- [x] Redaction scan: a grep over the files `npm pack` ships (credential patterns / personal paths / intranet addresses / Bearer tokens) — zero hits in the 1.12.0 package; docs/ is not in `files` and does not ship.
- [x] validate.mjs: all green — ten `OK` lines at 1.12.0: zero preset overrides plus the single insert row (the factory presets are no longer replicated), the runtime doctrine mount, the byte-stable watermark protocol, the client-half discovery surface, the npm/market surface, bundle isolation (zero runtime dependencies), the bundled skills parsing with intact assets, every bundled skill file shipping and every SKILL.md reference existing, the intent layer, and pool manual order.
- [x] README: English plus ten translations (`zh`, `zh-TW`, `ja`, `ko`, `es`, `fr`, `de`, `it`, `pt`, `ru`), carrying the same content section by section.
- [x] Behavior verification: `node scripts/validate.mjs` plus `npm test` (`node --test scripts/test/*.test.mjs` — 40 test files, 540 tests green at 1.12.0: Host-side logic under mocks plus the Client-side checks in the same suite).
- [x] Release pipeline `.github/workflows/publish.yml`: release published trigger → main branch only → parks for `release-publish` environment approval → tag vs package.json version consistency check → `npm ci` → validate → pack leak check (docs/ never ships) → `npm publish` (OIDC).

## Release-Day Procedure

1. Confirm locally that `node scripts/validate.mjs` is all green, `npm test` passes, and `npm pack --dry-run` keeps the audited shape (file count and size above; CI runs the validate and pack steps again).
2. Re-run the redaction scan over the packed file list (expect zero hits).
3. Version check: the version in `package.json` matches the Release tag about to ship (`v1.3.0` ↔ `1.3.0`; CI hard-validates it). `CHANGELOG.md` carries that version as its top section, dated the actual release day; the Release notes repeat that section.
4. README pack-size line: the 11 README files ship in the package, so the `npm pack --dry-run` figures on the maintenance line are self-referential — re-measure after any README edit and refresh the figures and the version on that line in all 11 files.
5. On GitHub, tag `v*` off main and publish the Release → Actions waits for `release-publish` environment approval → after approval, `npm publish` runs automatically.
6. Poll `npm view dsh-switchman dist-tags.latest` until it shows the new version (about 90–120 s of CDN propagation).
7. Post-release smoke test on a fresh profile: look the bundle up (`plugin_manager list_bundles`, or `plugin_market list_versions` when a market index is configured) → `plugin_manager install_bundle target=<install target>` → fully restart DSH → verify the badge / settings page / `[SWITCHMAN:...]` behavior triple.
8. If listing on dsh-market or similar directory sites, supplement the repo metadata per their submission conventions (topics, screenshots).

## Known Boundaries (quotable in release notes)

- DSH compatibility floor: since 1.12.0 the package installs and activates only on DSH 0.3.0-rc.4 or newer; older runtimes stay on 1.11.17.
- Live end-to-end behavior on the desktop app (real token-meter measurement, slash-command rendering) has no automated suite — the mock layer covers the Host logic, and the post-release smoke test is the live check.
- Since 1.11.16 there is nothing to re-sync after a DSH upgrade: the bundle carries zero preset overrides (`validate.mjs` fails on any id-targeted row), so factory-preset changes cannot break session creation.
- Protocol lines (`[SWITCHMAN:*]`) stay English — capture anchors depend on byte stability.
