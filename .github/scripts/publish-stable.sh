#!/usr/bin/env bash
set -euo pipefail

# Run only from the trusted default branch with the workflow's GITHUB_TOKEN.
record=.github/stable-candidate.json
tag=$(jq -er .tag "$record")
candidate=$(jq -er .commit "$record")
expected=$(jq -er .zipSha256 "$record")
[[ "$tag" =~ ^v[0-9]+\.[0-9]+\.[0-9]+$ && "$candidate" =~ ^[0-9a-f]{40}$ ]]
[[ "$expected" =~ ^[0-9a-f]{64}$ && "$ACCEPTED_ZIP_SHA256" == "$expected" ]] || {
  echo "Supply the SHA-256 of the ZIP that passed physical acceptance" >&2
  exit 1
}
python3 .github/scripts/stable_release.py verify
git diff --exit-code HEAD origin/develop -- "$record"
test "$(git rev-parse "refs/remotes/origin/release/$tag")" = "$candidate"
git show "$candidate:docs/release-notes/$tag.md" | cmp - prepared/notes.md

# On the first release, create main at the tested commit. Later releases may
# have an equivalent merge commit on main. Never advance an existing main.
stable=$candidate
refs=()
if git show-ref --verify --quiet refs/remotes/origin/main; then
  stable=$(git rev-parse refs/remotes/origin/main)
  git merge-base --is-ancestor "$candidate" "$stable"
  git diff --exit-code "$candidate" "$stable" --stat
else
  refs+=("$candidate:refs/heads/main")
fi
if git show-ref --verify --quiet "refs/tags/$tag"; then
  test "$(git rev-parse "refs/tags/$tag^{commit}")" = "$stable"
else
  refs+=("$stable:refs/tags/$tag")
fi

# A retry may complete an interrupted draft. Never replace uploaded assets.
assets=("prepared/release/stack-chan-firmware-$tag.zip" "prepared/release/stack-chan-firmware-$tag.zip.sha256")
expected_assets=$(jq -n --arg name "$(basename "${assets[0]}")" --arg zip "sha256:$expected" \
  --arg checksum "sha256:$(sha256sum "${assets[1]}" | cut -d' ' -f1)" \
  '{($name): $zip, ($name + ".sha256"): $checksum}')
verify_assets() {
  jq -e --argjson expected "$expected_assets" --arg mode "${2:-complete}" '
    all(.assets[]; .digest != null and .digest == $expected[.name]) and
    ((.draft and $mode == "resume") or ([.assets[].name] | sort) == ($expected | keys))
  ' <<< "$1" > /dev/null || {
    echo "Unexpected Release assets for $tag. Check filenames and SHA-256 digests." >&2
    exit 1
  }
}

release_id=$(gh api --paginate "repos/$GITHUB_REPOSITORY/releases?per_page=100" \
  --jq ".[] | select(.tag_name == \"$tag\") | .id")
if [[ -n "$release_id" ]]; then
  release=$(gh api "repos/$GITHUB_REPOSITORY/releases/$release_id")
  verify_assets "$release" resume
fi

git worktree add --detach pages refs/remotes/origin/gh-pages
rm -rf pages/web
mv prepared/web pages/web
git -C pages add --all -- web
if ! git -C pages diff --cached --quiet; then
  git -C pages -c user.name='GitHub Action' -c user.email='action@github.com' \
    commit -m "Deploy $tag from tested ZIP $expected"
  refs+=("$(git -C pages rev-parse HEAD):refs/heads/gh-pages")
fi

# A single ref transaction, authenticated by GITHUB_TOKEN, also avoids
# triggering older tag and main workflows embedded in the frozen candidate.
if (( ${#refs[@]} )); then
  git push --atomic origin "${refs[@]}"
fi

if [[ -z "$release_id" ]]; then
  release_id=$(gh api "repos/$GITHUB_REPOSITORY/releases" -f tag_name="$tag" -f target_commitish="$stable" \
    -f name="ｽﾀｯｸﾁｬﾝ $tag" -F body=@prepared/notes.md -F draft=true --jq .id)
  release=$(gh api "repos/$GITHUB_REPOSITORY/releases/$release_id")
fi
if [[ $(jq -r .draft <<< "$release") == true ]]; then
  for file in "${assets[@]}"; do
    if ! jq -e --arg name "$(basename "$file")" 'any(.assets[]; .name == $name)' <<< "$release" > /dev/null; then
      gh release upload "$tag" "$file"
    fi
  done
  release=$(gh api "repos/$GITHUB_REPOSITORY/releases/$release_id")
  verify_assets "$release"
  gh release edit "$tag" --verify-tag --title "ｽﾀｯｸﾁｬﾝ $tag" --notes-file prepared/notes.md --draft=false --prerelease=false --latest
fi
published=$(gh api "repos/$GITHUB_REPOSITORY/releases/tags/$tag")
verify_assets "$published"
