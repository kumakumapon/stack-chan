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

リリースでは、凍結してレビューした `develop` のスナップショットを、リリースブランチ経由で `main` に移します。

想定するリリース手順は以下です。

1. 対象の機能追加と修正を `develop` にマージし、リリース対象のコミットを確定する。
2. そのコミットから `release/vX.Y.Z` を作り、現在の `main` の履歴をリリースブランチ上で統合する。
3. package version を更新し、蓄積されたリリースノートと Changesets をレビューして、リリースブランチから `main` への pull request を作成する。
4. 自動検証と実機検証の後にリリース pull request をマージし、生成された `main` のコミットへタグを付ける。
5. 公開後に `main` を `develop` へマージする。

Changesets のリリース基準ブランチは `develop` です。
version とリリースノートはリリースブランチ上で更新します。
実機検証では[リリース前実機テスト](./release-device-test_ja.md)を使用し、候補コミットと結果をリリース pull request に記録します。
安定版の `vX.Y.Z` タグをpushすると、バージョンを検証してfirmware bundleを再構築し、GitHub Releaseの成果物を公開します。
リリース pull request の自動作成と、ファームウェアへの製品version埋め込みは今後の作業です。

### このforkで最初の安定版を準備する場合

`main` が存在しない初回は、確定した `develop` の40桁SHAから `release/v2.0.0` を作る。
このブランチ宛てのPRでFirmware・Webを2.0.0、Daily Workshopの変更を含む独立パッケージのGatewayを0.2.0にし、
47件のChangesetをリリースノートに反映する。CoreS3専用化と旧連携の廃止がmajorの根拠になる。

準備PRをリリースブランチへマージしたコミットを実機候補とする。Release、Build、Bundle、Gatewayを
そのブランチで手動実行し、各runの `head_sha` が候補と一致することを確認する。
同じSHAでもReleaseとBundleは別々にコンパイルする。実機の書き込みにはReleaseの候補ZIPを使用し、
Bundleからは同じSHAの `web-dist` を取得する。両方のActions artifactを展開した後、次の手順で
Releaseのチェックサムで確認したバイナリとWebの書き込み元を揃える。

1. 候補ZIPと同梱の `.sha256` を同じディレクトリに置き、`sha256sum --check stack-chan-firmware-v2.0.0.zip.sha256` を実行する。
2. `web-dist` を空のディレクトリへ展開し、その中の `flash/` に、チェックサムが一致した内側のZIPを展開する。
   `flash/tech.moddable.stackchan/m5stackchan_cores3/` にZIPと同じ3つの `.bin` があることを確認する。
3. `web-dist` の展開先で `python3 -m http.server --bind 127.0.0.1 8000` を起動し、`http://localhost:8000/flash/` で書き込む。

判定・候補SHA・Releaseのrun URL・ZIPのSHA-256は準備PRに記録する。[リリース前実機テスト](./release-device-test_ja.md)

最初の `main` の起点は、実機受け入れに合格し公開を決定した候補のSHAそのものとする。
`main` 作成時のpushは安定版Pagesを更新するため、作成は公開判断後に行う。現行のタグworkflowと安定版Pagesは再ビルドするため、公開前に受け入れ済みのバイナリを配布できることを確認する。そのうえでタグも同じSHAに付ける。
次のリリースからは上の通常手順を用いる。

## GitHub Pages

GitHub Pagesは`gh-pages`ブランチ内で安定版と開発版を別のディレクトリへ配置します。

| 元ブランチ | URL | 役割 |
| --- | --- | --- |
| `main` | `https://kumakumapon.github.io/stack-chan/web/` | 利用者向けの正本 |
| `develop` | `https://kumakumapon.github.io/stack-chan/develop/web/` | 次回リリースの開発版 |

`main`へのpushは正本だけを更新し、`develop`へのpushは開発版だけを更新します。
各ディレクトリには、その元ブランチからビルドしたWebアプリ、firmware bundle、schema、schematicsを配置します。
`release/*`はGitHub Pagesへ直接デプロイせず、pull requestごとのCloudflareプレビューで確認します。
プレビューにはpull requestの候補から生成したWebアプリ、firmware bundle、schematicsと、その候補に含まれるschemaを使用し、`gh-pages`上の生成済み成果物は流用しません。
