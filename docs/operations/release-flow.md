# Branch and Release Flow

M5StackChan CoreS3 is the only supported and distributed hardware. Release ZIPs contain only the `m5stackchan_cores3` binaries.
WASM and Linux are development/test environments. Retained historical platforms and shared SDK/driver dependencies do not imply hardware support.

This repository uses the following branch model for a frozen release:

```text
main <- release/* <- develop <- feat/* | fix/*
```

## Branch roles

- `main` is the stable branch. It should represent released or release-ready source and is the branch users can rely on for setup instructions.
- `develop` is the default branch and integration branch for the next release. Feature and fix pull requests target this branch by default.
- `release/*` is a temporary branch cut from a fixed `develop` commit. Only release metadata and changes required to reconcile `main` are added after the freeze.
- `feat/*` and `fix/*` are topic branches for focused changes.

## Pull requests

- Create topic branches from `develop`.
- Open feature and fix pull requests against `develop`.
- Keep each pull request focused on one change.
- Include the release impact in the pull request description: `none`, `patch`, `minor`, or `major`.
- Add a Changeset or release note text for user-visible firmware or web changes, or explain why none is needed.

## Releases

Releases move a frozen and reviewed `develop` snapshot to `main` through a release branch.

The expected release path is:

1. Merge the intended feature and fix pull requests into `develop` and select the exact release commit.
2. Create `release/vX.Y.Z` from that commit and reconcile the current `main` history on the release branch.
3. Update package versions, review accumulated release notes and Changesets, and open a pull request from the release branch to `main`.
4. Merge the release pull request after automated and hardware validation, then tag the resulting `main` commit.
5. Merge `main` back into `develop` after publication.

Changesets are configured with `develop` as the release base branch. Version bumps and release notes are prepared on the release branch. Record the candidate commit and hardware results in the release pull request using the [physical-device release checklist](./release-device-test_ja.md). A stable `vX.Y.Z` tag validates the versions, rebuilds the firmware bundle, and publishes the GitHub Release assets. Automated release pull requests and firmware product-version embedding remain future work.

### First stable release of this fork

For the first stable release of this fork, cut `release/v2.0.0` from the selected
`develop` SHA and review version metadata and all 47 pending Changesets in a PR
to that branch. The CoreS3-only distribution and retired integrations require
firmware and Web 2.0.0. The independent Gateway package advances to 0.2.0.
Run Release, Build, Bundle and Gateway on the merged candidate SHA. Release
produces a ZIP and SHA-256. Release and Bundle compile firmware independently, even for the same commit.
For a localhost flash, unpack Bundle's `web-dist` for the candidate SHA into an
empty directory. Verify the inner Release ZIP with its supplied SHA-256, then
extract that ZIP into the site's `flash/` directory. It places the three tested
binaries in `flash/tech.moddable.stackchan/m5stackchan_cores3/`. Serve the site
root with `python3 -m http.server --bind 127.0.0.1 8000` and open `http://localhost:8000/flash/`.
Record the [hardware acceptance](./release-device-test_ja.md) against that SHA
and record the Release run and ZIP SHA-256 in the preparation PR. The tag and
stable Pages workflows rebuild firmware. Verify that the accepted binaries will
be distributed before publication. After acceptance and the decision to publish, create
the initial `main` at the accepted SHA and tag that commit. Creating `main`
can update stable Pages. Subsequent releases follow the normal branch model.

## GitHub Pages

GitHub Pages keeps stable and development artifacts in separate directories on the `gh-pages` branch.

| Source branch | URL | Role |
| --- | --- | --- |
| `main` | `https://kumakumapon.github.io/stack-chan/web/` | Canonical user-facing site |
| `develop` | `https://kumakumapon.github.io/stack-chan/develop/web/` | Preview of the next release |

A push to `main` updates only the canonical site, and a push to `develop` updates only the development site.
Each directory contains the Web application, firmware bundle, schema, and schematics built from its source branch.
A `release/*` branch does not deploy directly to GitHub Pages and is checked through its per-pull-request Cloudflare preview.
The preview uses the Web application, firmware bundle, and schematics generated from the pull-request candidate together with that candidate's schema; it does not reuse generated artifacts from the `gh-pages` baseline.
