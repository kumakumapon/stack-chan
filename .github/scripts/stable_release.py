"""Prepare stable Pages and Release assets from a single CoreS3 acceptance ZIP."""

import hashlib
import io
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path
from zipfile import ZipFile

BUNDLE = "tech.moddable.stackchan"
TARGET = "m5stackchan_cores3"
MANIFEST = f"manifest_esp32_{TARGET}.json"
PARTS = {"bootloader.bin": 0, "partition-table.bin": 32768, "xs_esp32.bin": 65536}


def require(condition: bool, message: str) -> None:
    if not condition:
        raise ValueError(message)


def digest(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def check_source(
    record: dict, repository: str, workflow: str, name: str, pin: dict, run: dict, artifact: dict
) -> None:
    require(
        run["id"] == pin["run"] and run["path"] == f".github/workflows/{workflow}.yml",
        f"Unexpected workflow for {name}",
    )
    require(
        run["event"] == "workflow_dispatch" and run["status"] == "completed" and run["conclusion"] == "success",
        f"Unsuccessful or untrusted run for {name}",
    )
    require(
        run["head_repository"]["full_name"] == repository
        and run["repository"]["full_name"] == repository
        and run["head_sha"] == record["commit"]
        and run["head_branch"] == "release/" + record["tag"],
        f"Wrong candidate for {name}",
    )
    require(
        artifact["id"] == pin["artifact"]
        and artifact["name"] == name
        and artifact["workflow_run"]["id"] == run["id"]
        and not artifact["expired"]
        and artifact["digest"] == pin["digest"],
        f"Missing or mismatched artifact for {name}",
    )


def download(record: dict, key: str, workflow: str, name: str) -> ZipFile:
    repository = os.environ["GITHUB_REPOSITORY"]
    pin = record[key]

    def get(path: str) -> bytes:
        return subprocess.check_output(["gh", "api", f"repos/{repository}/actions/{path}"])

    run = json.loads(get(f"runs/{pin['run']}"))
    artifact = json.loads(get(f"artifacts/{pin['artifact']}"))
    check_source(record, repository, workflow, name, pin, run, artifact)
    data = get(f"artifacts/{pin['artifact']}/zip")
    require("sha256:" + digest(data) == pin["digest"], f"Artifact digest mismatch for {name}")
    return ZipFile(io.BytesIO(data))


def read_firmware(record: dict, assets: Path) -> dict[str, bytes]:
    filename = f"stack-chan-firmware-{record['tag']}.zip"
    archive = (assets / filename).read_bytes()
    require(digest(archive) == record["zipSha256"], "Release ZIP differs from the recorded candidate")
    checksum = (assets / (filename + ".sha256")).read_text().splitlines()
    require(checksum == [record["zipSha256"] + "  " + filename], "Unexpected SHA-256 sidecar")
    require(set(record["binaries"]) == PARTS.keys(), "Incomplete binary hashes")

    expected = {f"{BUNDLE}/{TARGET}/{part}": part for part in PARTS}
    with ZipFile(io.BytesIO(archive)) as bundle:
        entries = [entry.filename for entry in bundle.infolist() if not entry.is_dir()]
        require(sorted(entries) == sorted(expected), "Unexpected or missing CoreS3 ZIP entries")
        binaries = {}
        for path, part in expected.items():
            data = bundle.read(path)
            require(bool(data) and digest(data) == record["binaries"][part], f"Invalid binary: {part}")
            binaries[part] = data
        return binaries


def verify(record: dict, output: Path) -> None:
    binaries = read_firmware(record, output / "release")
    flash = output / "web" / "flash"
    require(list(flash.glob("manifest_esp32_*.json")) == [flash / MANIFEST], "Unexpected flash manifests")
    manifest = json.loads((flash / MANIFEST).read_text())
    require("v" + manifest["version"] == record["tag"], "Wrong Web version")
    (build,) = manifest["builds"]
    require(build["chipFamily"] == "ESP32-S3", "Wrong flash chip")
    parts = build["parts"]
    expected = {f"{BUNDLE}/{TARGET}/{part}": offset for part, offset in PARTS.items()}
    require(
        len(parts) == len(expected) and {p["path"]: p["offset"] for p in parts} == expected,
        "Wrong flash paths or offsets",
    )
    firmware = flash / BUNDLE
    require(list(firmware.iterdir()) == [firmware / TARGET], "Unexpected firmware targets")
    require({p.name for p in (firmware / TARGET).iterdir()} == PARTS.keys(), "Unexpected firmware parts")
    for part, data in binaries.items():
        require((firmware / TARGET / part).read_bytes() == data, f"Pages differs from Release: {part}")
    print(f"Verified {record['tag']} at {record['commit']}, ZIP SHA-256 {record['zipSha256']}")


def prepare(record: dict, candidate: Path, output: Path, schematics: Path) -> None:
    """Only the trusted workflow checkout supplies code. Candidate files are data."""
    tag = record["tag"]
    require(re.fullmatch(r"v[0-9]+\.[0-9]+\.[0-9]+", tag) is not None, "Invalid release tag")
    head = subprocess.check_output(["git", "-C", candidate, "rev-parse", "HEAD"], text=True).strip()
    require(head == record["commit"], "Source checkout differs from candidate SHA")
    subprocess.run(
        [
            "node",
            "--input-type=module",
            "-e",
            (
                "import { validateRelease } from './firmware/scripts/lib/release-validation.mjs'; "
                "validateRelease(process.argv[1], process.argv[2])"
            ),
            candidate,
            tag,
        ],
        check=True,
    )

    assets = output / "release"
    assets.mkdir(parents=True)
    filename = f"stack-chan-firmware-{tag}.zip"
    with download(record, "release", "release", "stack-chan-release-" + tag) as source:
        require(sorted(source.namelist()) == [filename, filename + ".sha256"], "Unexpected release files")
        for name in source.namelist():
            (assets / name).write_bytes(source.read(name))
    binaries = read_firmware(record, assets)
    shutil.copyfile(candidate / "docs/release-notes" / f"{tag}.md", output / "notes.md")

    with tempfile.TemporaryDirectory() as directory:
        web = Path(directory) / "web"
        firmware = Path(directory) / BUNDLE
        (firmware / TARGET).mkdir(parents=True)
        for part, data in binaries.items():
            (firmware / TARGET / part).write_bytes(data)
        with download(record, "web", "bundle", "web-dist") as site:
            site.extractall(web)
        require(
            (web / "flash" / MANIFEST).read_bytes() == (candidate / "web/flash" / MANIFEST).read_bytes(),
            "Web installer manifest differs from the candidate",
        )
        subprocess.run(
            [
                "node",
                ".github/scripts/update-pages-bundle.mjs",
                web,
                firmware,
                candidate / "docs/specs/stackchan-mod.schema.json",
                output,
                "web",
                schematics,
            ],
            check=True,
        )
    verify(record, output)


if __name__ == "__main__":
    candidate_record = json.loads(Path(".github/stable-candidate.json").read_text())
    if sys.argv[1:] == ["prepare"]:
        prepare(candidate_record, Path("candidate"), Path("prepared"), Path("pages-schematics"))
    elif sys.argv[1:] == ["verify"]:
        verify(candidate_record, Path("prepared"))
    else:
        sys.exit("Usage: stable_release.py prepare|verify")
