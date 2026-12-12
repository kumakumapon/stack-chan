"""Check promotion with synthetic firmware, a local Git remote and no network."""

import json
import os
import shutil
import subprocess
import tempfile
import unittest
from pathlib import Path
from zipfile import ZipFile

from stable_release import BUNDLE, MANIFEST, PARTS, TARGET, check_source, digest, verify


class StableReleaseTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.output = self.root / "prepared"
        self.zip = self.output / "release/stack-chan-firmware-v2.0.0.zip"
        self.zip.parent.mkdir(parents=True)
        self.flash = self.output / "web/flash"
        self.device = self.flash / BUNDLE / TARGET
        self.device.mkdir(parents=True)
        self.record = {"tag": "v2.0.0", "commit": "a" * 40}
        self.parts = {part: part.encode() for part in PARTS}
        self.write_zip()
        for name, data in self.parts.items():
            (self.device / name).write_bytes(data)
        self.build = {
            "chipFamily": "ESP32-S3",
            "parts": [
                {"path": f"{BUNDLE}/{TARGET}/{name}", "offset": offset} for name, offset in PARTS.items()
            ],
        }
        self.write_manifest()

    def write_manifest(self):
        (self.flash / MANIFEST).write_text(json.dumps({"version": "2.0.0", "builds": [self.build]}))

    def write_zip(self):
        with ZipFile(self.zip, "w") as archive:
            for name, data in self.parts.items():
                archive.writestr(f"{BUNDLE}/{TARGET}/{name}", data)
        self.record["binaries"] = {name: digest(data) for name, data in self.parts.items()}
        self.record["zipSha256"] = digest(self.zip.read_bytes())
        self.zip.with_suffix(".zip.sha256").write_text(self.record["zipSha256"] + "  " + self.zip.name + "\n")

    def test_only_matching_successful_candidate_runs(self):
        repo = "owner/repo"
        pin = {"run": 1, "artifact": 2, "digest": "sha256:" + "b" * 64}
        run = {
            "id": 1,
            "path": ".github/workflows/bundle.yml",
            "event": "workflow_dispatch",
            "status": "completed",
            "conclusion": "success",
            "repository": {"full_name": repo},
            "head_repository": {"full_name": repo},
            "head_sha": self.record["commit"],
            "head_branch": "release/v2.0.0",
        }
        artifact = {
            "id": 2,
            "name": "web-dist",
            "workflow_run": {"id": 1},
            "expired": False,
            "digest": pin["digest"],
        }
        args = (self.record, repo, "bundle", "web-dist", pin)
        check_source(*args, run, artifact)
        for change in [
            {"event": "pull_request"},
            {"conclusion": "failure"},
            {"head_sha": "c" * 40},
            {"head_branch": "develop"},
            {"head_repository": {"full_name": "fork/repo"}},
            {"path": ".github/workflows/other.yml"},
        ]:
            with self.subTest(change=change), self.assertRaises(ValueError):
                check_source(*args, run | change, artifact)
        for change in [
            {"expired": True},
            {"id": 3},
            {"digest": "wrong"},
            {"workflow_run": {"id": 4}},
        ]:
            with self.subTest(change=change), self.assertRaises(ValueError):
                check_source(*args, run, artifact | change)

    def test_rejects_changed_zip_or_checksum(self):
        self.zip.with_suffix(".zip.sha256").write_text("unrelated")
        with self.assertRaisesRegex(ValueError, "sidecar"):
            verify(self.record, self.output)
        self.zip.write_bytes(self.zip.read_bytes() + b"repacked")
        with self.assertRaisesRegex(ValueError, "ZIP differs"):
            verify(self.record, self.output)

    def test_rejects_empty_missing_or_additional_parts_even_when_hashes_match(self):
        variants = [
            self.parts | {"bootloader.bin": b""},
            {name: data for name, data in self.parts.items() if name != "bootloader.bin"},
            self.parts | {"unexpected.bin": b"extra"},
        ]
        for parts in variants:
            with self.subTest(parts=parts), self.assertRaises(ValueError):
                self.parts = parts
                self.write_zip()
                verify(self.record, self.output)

    def test_rejects_wrong_flash_offsets(self):
        self.build["parts"][1]["offset"] += 1
        self.write_manifest()
        with self.assertRaisesRegex(ValueError, "offsets"):
            verify(self.record, self.output)

    def test_rejects_independent_build_and_wrong_pin(self):
        verify(self.record, self.output)
        self.record["binaries"]["xs_esp32.bin"] = "f" * 64
        with self.assertRaisesRegex(ValueError, "Invalid binary"):
            verify(self.record, self.output)
        self.write_zip()
        (self.device / "xs_esp32.bin").write_bytes(b"independent build of the same commit")
        with self.assertRaisesRegex(ValueError, "Pages differs"):
            verify(self.record, self.output)

    def test_publication_and_retry_on_local_remote(self):
        remote = self.root / "remote.git"
        env = {
            "HOME": str(self.root),
            "PATH": f"{self.root}:{os.environ['PATH']}",
            "GITHUB_REPOSITORY": "owner/repo",
            "ACCEPTED_ZIP_SHA256": "0" * 64,
        }

        def git(*args):
            return subprocess.check_output(
                ["git", "-c", "user.name=test", "-c", "user.email=test@example.org", *args],
                cwd=self.root,
                env=env,
                text=True,
            ).strip()

        git("init", "--quiet", "-b", "develop")
        git("init", "--quiet", "--bare", remote)
        git("remote", "add", "origin", remote)
        notes = self.root / "docs/release-notes/v2.0.0.md"
        notes.parent.mkdir(parents=True)
        notes.write_text("release notes")
        shutil.copy(notes, self.output / "notes.md")
        (self.root / "develop").mkdir()
        (self.root / "develop/index.html").write_text("preview")
        git("add", "docs", "develop")
        git("commit", "-qm", "candidate")
        self.record["commit"] = git("rev-parse", "HEAD")
        git("push", "-q", "origin", "HEAD:refs/heads/release/v2.0.0", "HEAD:refs/heads/gh-pages")
        scripts = self.root / ".github/scripts"
        scripts.mkdir(parents=True)
        for name in ["publish-stable.sh", "stable_release.py"]:
            shutil.copy(Path(__file__).parent / name, scripts / name)
        (self.root / ".github/stable-candidate.json").write_text(json.dumps(self.record))
        git("add", ".github")
        git("commit", "-qm", "pin candidate on develop")
        git("push", "-q", "origin", "develop")

        # Stand in for GitHub. Uploads must create new files and a published release is immutable.
        gh = self.root / "gh"
        gh.write_text("""#!/bin/bash
set -eu
case "$1 $2" in
  'api --paginate') if [[ -d assets ]]; then echo 1; fi ;;
  'api repos/owner/repo/releases') mkdir assets; echo 1 ;;
  'api repos/owner/repo/releases/'*)
    draft=true
    if [[ -f published ]]; then draft=false; fi
    (for file in assets/*; do
      if [[ -f "$file" ]]; then
        jq -n --arg name "$(basename "$file")" --arg digest "sha256:$(sha256sum "$file" | cut -d' ' -f1)" \\
          '{name: $name, digest: $digest}'
      fi
    done) | jq -s --argjson draft "$draft" '{draft: $draft, assets: .}' ;;
  'release upload') test ! -e published; test ! -f "assets/$(basename "$4")"; cp "$4" assets/ ;;
  'release edit') test ! -e published; touch published ;;
  *) exit 2 ;;
esac
""")
        gh.chmod(0o755)

        def publish():
            return subprocess.run(
                ["bash", scripts / "publish-stable.sh"],
                cwd=self.root,
                env=env,
                capture_output=True,
                text=True,
                check=False,
            )

        self.assertNotEqual(publish().returncode, 0)
        self.assertEqual(git("ls-remote", "origin", "refs/heads/main", "refs/tags/*"), "")
        self.assertEqual(git("rev-parse", "origin/gh-pages"), self.record["commit"])
        env["ACCEPTED_ZIP_SHA256"] = self.record["zipSha256"]
        # A conflicting draft must stop the operation before any refs change.
        assets = self.root / "assets"
        assets.mkdir()
        (assets / self.zip.name).write_bytes(b"conflicting draft")
        self.assertNotEqual(publish().returncode, 0)
        self.assertEqual(git("ls-remote", "origin", "refs/heads/main", "refs/tags/*"), "")
        self.assertEqual(git("rev-parse", "origin/gh-pages"), self.record["commit"])
        (assets / self.zip.name).unlink()
        assets.rmdir()
        for scenario in ["first release", "partial draft", "already published"]:
            if scenario == "partial draft":
                (self.root / "published").unlink()
                (assets / (self.zip.name + ".sha256")).unlink()
            result = publish()
            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertTrue((self.root / "published").exists())
            self.assertEqual((assets / self.zip.name).read_bytes(), self.zip.read_bytes())
            self.assertTrue((assets / (self.zip.name + ".sha256")).is_file())
            git("fetch", "-q", "--tags", "origin")
            for ref in ["origin/main", "refs/tags/v2.0.0"]:
                self.assertEqual(git("rev-parse", ref), self.record["commit"])
            self.assertEqual(git("show", "origin/gh-pages:develop/index.html"), "preview")
            for name, data in self.parts.items():
                self.assertEqual(
                    git("show", f"origin/gh-pages:web/flash/{BUNDLE}/{TARGET}/{name}"), data.decode()
                )
            shutil.copytree(self.root / "pages/web", self.output / "web")
            git("worktree", "remove", "pages")
        (assets / self.zip.name).write_bytes(b"mismatch")
        self.assertNotEqual(publish().returncode, 0)
