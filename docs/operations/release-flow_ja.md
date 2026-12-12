# ブランチとリリースフロー

対応・配布対象はM5StackChan CoreS3のみです。リリースZIPには`m5stackchan_cores3`のバイナリだけを含めます。
WASMとLinuxは開発・検証用です。旧機種のSDK定義や共通ドライバーが残っていても、対応機種には含めません。

このリポジトリでは、リリースを凍結する際に以下のブランチモデルを使用します。

```text
main <- release/* <- develop <- feat/* | fix/*
```

## ブランチの役割

- `main` は安定版ブランチです。
  リリース済み、またはリリース可能なソースを表し、利用者がセットアップ手順の基準として参照できる状態にします。
- `develop` はデフォルトブランチであり、次回リリース向けの統合ブランチです。
  機能追加や修正の pull request は、原則としてこのブランチを向け先にします。
- `release/*` は、確定した `develop` のコミットから作成する一時ブランチです。
  凍結後はリリース用メタデータと `main` の履歴統合に必要な変更だけを追加します。
- `feat/*` と `fix/*` は、個別の変更に対応する作業ブランチです。

## Pull request

- 作業ブランチは `develop` から作成します。
- 機能追加や修正の pull request は `develop` に向けます。
- 各 pull request は 1 つの変更に集中させます。
- pull request の説明には、リリース影響を `none`、`patch`、`minor`、`major` のいずれかで記載します。
- 利用者に見えるファームウェアまたは Web の変更には、Changeset またはリリースノート本文を追加します。
  不要な場合は、その理由を説明します。

## リリース

1. 対象の変更を `develop` へマージし、確定したコミットから `release/vX.Y.Z` を作ります。既存の `main` があれば履歴を統合します。
2. リリースブランチでバージョンとリリースノートを更新し、Changesetsをレビューして消費します。基準ブランチは `develop` です。通常は `main` 宛てにリリースPRを作ります。初回はリリースブランチ宛ての準備PRでレビューします。
3. 候補コミットを確定し、リリースブランチでRelease、Build、Bundle、Gatewayを手動実行します。全runの `head_sha` と成功を確認します。
4. 下記の手順で候補を固定し、配布内容を検証して実機受け入れを行います。合格後に公開を判断します。
5. 既存の `main` がある場合は、候補の履歴とファイル内容を保つマージコミットでリリースPRを統合します。公開後に `main` を `develop` にマージします。

### 配布候補を固定する

同じSHAでもReleaseとBundleが独立にビルドしたバイナリは一致しないことがあります。
[候補記録](../../.github/stable-candidate.json)を `develop` 宛てのPRで更新します。
記録は実機合格や公開承認を意味しません。

- `tag` と候補の40桁の `commit` を記入します。Releaseの `stack-chan-release-vX.Y.Z` とBundleの `web-dist` について、run ID、artifact ID、GitHubの外側ZIPの `digest` を記録します。
- Releaseのartifactを展開して、内側の `stack-chan-firmware-vX.Y.Z.zip` と同梱の `.sha256` を照合します。内側ZIPのSHA-256を `zipSha256`、その中のCoreS3用3ファイルのSHA-256を `binaries` に記録します。
- [Promote verified CoreS3 release](https://github.com/kumakumapon/stack-chan/actions/workflows/promote.yml) がPRとマージ後に読み取り専用で検証します。手動で確認する場合も `develop` を選び、`publish` はオフのままにします。
  元のrun、バージョン、ZIP、3ファイル、書き込み先とオフセットを照合し、同じSHAのWebに内側ZIPの3ファイルを配置します。Bundleでビルドしたファームウェアは安定版へ配布しません。

### 実機受け入れ

1. 検証runの `verified-cores3-*` を空のディレクトリに展開します。`release/` で `sha256sum --check stack-chan-firmware-vX.Y.Z.zip.sha256` を実行し、内側ZIPのSHA-256と候補記録を照合します。実際のバージョンを指定してください。
2. `web/` で `python3 -m http.server --bind 127.0.0.1 8000` を起動し、`http://localhost:8000/flash/` から書き込みます。
3. [リリース前実機テスト](./release-device-test_ja.md)の結果、候補SHA、元のReleaseと検証runのURL、内側ZIPのSHA-256をリリースPRまたは準備PRへ記録します。
   元のartifactが失効した場合は公開を停止します。同じコミットを再ビルドした成果物に差し替える場合も候補記録を更新し、実機で再検証します。

### 合格後の公開

公開を決定した担当者が **`develop`** のPromoteを手動実行し、`publish` をオンにして `accepted_zip_sha256` に実機で合格した内側ZIPの64桁のSHA-256を入力します。
検証が再度成功し、候補記録、リリースブランチと入力が一致した場合のみ公開します。既存の `main` は候補を履歴に含み、全ファイルが同一である必要があります。

Promoteは初回の `main`、安定版タグ、`gh-pages` の更新を一括でpushします。GitHub Releaseには元のZIPとチェックサムを添付し、両方のハッシュを確認してからドラフトを公開します。最後に安定版Pagesで配信される3ファイルを検証します。
push後に失敗した場合は各ref、ReleaseとPagesの状態を確認し、同じ入力で再実行できます。既存のタグや添付ファイルが異なる場合は停止し、上書きしません。

### 初回 v2.0.0

[準備PR #110](https://github.com/kumakumapon/stack-chan/pull/110)の候補は `release/v2.0.0` の `444df3ae40962d065c2e11e6d835d0fe5c082350` です。
旧候補 `d8769e09` では、Webインストーラーが空のファイルを含む書き込みを成功と表示する場合がありました。新候補では書き込み前に中止します。
また、Gatewayの実行時依存にHighの勧告があったため、実機受け入れ前にGatewayとWebのjsdomが使う `ws` を8.23.2に更新しました。
Firmware・Webは2.0.0、Gatewayは0.2.0のままです。[リリースノート](https://github.com/kumakumapon/stack-chan/blob/444df3ae40962d065c2e11e6d835d0fe5c082350/docs/release-notes/v2.0.0.md)では凍結時の47件のChangesetと凍結後の修正を分けています。

[Release](https://github.com/kumakumapon/stack-chan/actions/runs/48992280166)と[Bundle](https://github.com/kumakumapon/stack-chan/actions/runs/48992279977)の元のartifactは2027年3月12日（UTC）に失効予定です。
同じSHAの[Build](https://github.com/kumakumapon/stack-chan/actions/runs/48992280326)と[Gateway](https://github.com/kumakumapon/stack-chan/actions/runs/48992280571)も確認し、新しいZIPでの実機結果を準備PR #110に記録します。
この候補で合格し公開を決定した場合、最初の `main` と `v2.0.0` は両方ともこのSHAを指します。

**初回の `main` とタグを直接pushせず、古い `main` 上でBundleを手動実行しないでください。**
この候補には再ビルドして公開する旧workflowが含まれます。PromoteはActionsの `GITHUB_TOKEN` でrefを作成し、旧workflowの連鎖起動を防ぎます。個人トークンに置き換えず、以後も `develop` の公開手順を参照してください。

## GitHub Pages

GitHub Pagesは`gh-pages`ブランチ内で安定版と開発版を別のディレクトリへ配置します。

| 元ブランチ | URL | 役割 |
| --- | --- | --- |
| `main` | `https://kumakumapon.github.io/stack-chan/web/` | 利用者向けの正本 |
| `develop` | `https://kumakumapon.github.io/stack-chan/develop/web/` | 次回リリースの開発版 |

Promoteが正本の `web/` を更新し、`develop` のBundleは開発版の `develop/web/` だけを更新します。
各ディレクトリにはWebアプリ、ファームウェア、schema、schematicsを配置します。
`release/*` から直接デプロイしません。PRごとのCloudflareプレビューは独立ビルドのため、実機受け入れには上記の検証済みWebを使います。
