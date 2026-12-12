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

1. Merge the intended changes into `develop`, cut `release/vX.Y.Z` from a fixed commit and reconcile any existing `main` history.
2. Update versions and notes and review and consume pending Changesets on the release branch. The Changesets base is `develop`. Open a release PR to `main`, or a preparation PR to the release branch for the first release.
3. Run Release, Build, Bundle and Gateway manually on the release branch. Check that all four runs succeeded at the same candidate SHA.
4. Pin and verify the assets as described below. Complete physical acceptance and make the publication decision.
5. For an existing `main`, merge the release PR with a merge commit preserving the candidate history and file tree. Merge `main` back into `develop` after publication.

### Pin the candidate

Independent builds of one SHA can produce different firmware. Update the [candidate record](../../.github/stable-candidate.json) in a PR to `develop`. This record identifies the inputs. Physical acceptance and publication approval are separate steps.

- Set `tag` and the full `commit`. For Release's `stack-chan-release-vX.Y.Z` and Bundle's `web-dist`, record the run ID, artifact ID and GitHub digest of each outer archive.
- Unpack the Release artifact and check the inner `stack-chan-firmware-vX.Y.Z.zip` against the supplied `.sha256`. Record the inner ZIP's SHA-256 in `zipSha256` and the three CoreS3 file hashes in `binaries`.
- [Promote verified CoreS3 release](https://github.com/kumakumapon/stack-chan/actions/workflows/promote.yml) runs read-only verification on the PR and after merge. For a manual check, select `develop` and leave `publish` off.
  It checks the source runs, versions, ZIP, binaries, flash paths and offsets. It places the three binaries from the inner ZIP into the Web artifact from the same SHA. Bundle's independently compiled firmware stays out of stable distribution.

### Physical acceptance

1. Unpack the verification run's `verified-cores3-*` artifact in an empty directory. In `release/`, run `sha256sum --check stack-chan-firmware-vX.Y.Z.zip.sha256` with the actual version. Compare the inner ZIP hash with the candidate record.
2. In `web/`, run `python3 -m http.server --bind 127.0.0.1 8000` and flash from `http://localhost:8000/flash/`.
3. Record the [device checklist](./release-device-test_ja.md) results, candidate SHA, original Release and verification run URLs and inner ZIP SHA-256 in the release or preparation PR. Expired source artifacts block promotion. Pin and test any replacement build on hardware again, even for the same commit.

### Publish after acceptance

After approval, run Promote manually from **`develop`**. Enable `publish` and supply the tested inner ZIP's 64-character SHA-256 in `accepted_zip_sha256`. The workflow repeats verification and checks the current candidate record, release branch and supplied digest. An existing `main` must contain the candidate in its history with identical file contents.

Promote pushes the initial `main`, stable tag and `gh-pages` update in one transaction. It attaches the original ZIP and checksum to a draft GitHub Release, verifies both digests, publishes the draft and checks all three live Pages downloads. If a step fails after the push, inspect the refs, Release and Pages and retry with the same inputs. A conflicting tag or attachment stops publication. Existing assets are never overwritten.

### First stable release of this fork

[Preparation PR #110](https://github.com/kumakumapon/stack-chan/pull/110) produced `444df3ae40962d065c2e11e6d835d0fe5c082350` on `release/v2.0.0`. It replaces `d8769e09` to prevent the Web installer from reporting success with an empty file and to address a High advisory affecting the Gateway runtime. Both Gateway and Web's jsdom now use `ws` 8.23.2. The [release notes](https://github.com/kumakumapon/stack-chan/blob/444df3ae40962d065c2e11e6d835d0fe5c082350/docs/release-notes/v2.0.0.md) distinguish these fixes from the 47 Changesets reviewed at the freeze. Firmware and Web remain at 2.0.0 and Gateway at 0.2.0.

The original [Release](https://github.com/kumakumapon/stack-chan/actions/runs/48992280166) and [Bundle](https://github.com/kumakumapon/stack-chan/actions/runs/48992279977) artifacts expire on March 12, 2027 UTC. Check [Build](https://github.com/kumakumapon/stack-chan/actions/runs/48992280326) and [Gateway](https://github.com/kumakumapon/stack-chan/actions/runs/48992280571) at the same SHA and record hardware results for the new ZIP in PR #110. If this candidate passes and publication is approved, both initial `main` and `v2.0.0` point to that exact SHA.

**Avoid pushing the initial `main` or tag directly or running Bundle manually on that legacy `main`.** This frozen commit includes older workflows that rebuild and publish. Promote creates refs with the Actions `GITHUB_TOKEN` to prevent those workflows from running. Keep that token in place and use the release instructions on `develop`.

## GitHub Pages

GitHub Pages keeps stable and development artifacts in separate directories on the `gh-pages` branch.

| Source branch | URL | Role |
| --- | --- | --- |
| `main` | `https://kumakumapon.github.io/stack-chan/web/` | Canonical user-facing site |
| `develop` | `https://kumakumapon.github.io/stack-chan/develop/web/` | Preview of the next release |

Promote updates the canonical `web/` site. Bundle on `develop` updates only `develop/web/`.
Each site includes the Web application, firmware, schema and schematics.
Release branches never deploy directly. Cloudflare PR previews compile firmware separately. Use the verified site above for hardware acceptance.
