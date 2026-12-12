# リポジトリの品質チェックと依存更新

## CIとローカルの入口

| 対象 | チェック | CI |
| --- | --- | --- |
| Firmware | `npm test`、`npm run test:python`、`npm run check:architecture`、Biome | `build.yml`の`test-fast` / `biome` |
| Web | `npm run format`、型チェック、Node / React / ブラウザーテスト、`npm audit --audit-level=high` | `build.yml` |
| Gateway | `npm run check`、`npm run typecheck`、`npm test`、`npm run test:python`、`npm audit --audit-level=high` | `gateway.yml` |

コマンドは各ディレクトリで実行する。Firmwareの依存監査も`test-fast`で実行する。
Firmwareの`scripts/lib/*.test.mjs`はglobで検出し、新しいテストを手書き一覧へ追加する必要はない。
Pythonの2スイートは標準ライブラリだけで実行できる。音声モデルの取得、外部AI API、実機USBは使用しない。
既存の[CI集約方針](ci-validation_ja.md)は維持する。
依存とActionsの整合性テストは`web/repository-dependencies.test.mjs`に置き、
YAML parserをインストール済みのWeb Nodeテストで実行する。
配布物の最終組み立てジョブは追加のnpm依存なしでworkflowスクリプトのテストを実行できる。

Webは既存のPrettier設定を`format` / `format:fix`とCIで共用する。
生成物・vendor・npm生成のlockfileは`.prettierignore`に明記し、所有するソース・設定は検査する。
GatewayのBiomeは`src`に加えて`scripts`とルートのJSON / YAML設定を対象にする。
Pythonの整形・静的解析はBiomeの対象外で、現状は上記の動作テストを使う。

`firmware`で`npm run install-hook`を実行すると、ルートのlefthookが
変更のあるfirmware / gateway / webをpre-commitで検査する。
各対象の`npm ci`を先に実行する。GatewayとWebはパッケージ全体を検査するため、
部分的にstageした変更も含めて作業ツリーを整えてからcommitする。

## バージョン方針

- 直接npm依存は、実際に検証したlockfileの解決済みバージョンをexactで指定する。
  SDKと連動する`@moddable/typings`は手動更新を維持する。
- TypeScriptはfirmware / web / gatewayで7.0.2、Biomeはfirmware / gatewayで2.5.10を基準とする。
  例外として、`firmware/tools/typedoc`はTypeDoc 0.28のpeer対応範囲に合わせて
  TypeScript 6.0.3を分離して使う。アプリのコンパイラは変更しない。
- 外部GitHub ActionsはSHA固定とし、コメントでバージョンを示す。
  同じActionはcomposite actionとworkflowで同じSHAを使う。
- Renovateはfirmware / web / gatewayを別グループにし、lockfile更新も分離する。
  通常npm更新の7日待機、major更新のDashboard承認、自動マージ無効を維持する。

### Renovate App の稼働確認

このリポジトリはforkのため、ルートの `renovate.json` に `forkProcessing: "enabled"` を指定する。
Mend Appに全リポジトリを許可した場合も、forkの自動検出ではこのファイル名が必要になる。[Renovateのfork処理](https://docs.renovatebot.com/configuration-options/#forkprocessing)

1. 所有者の [Installed GitHub Apps](https://github.com/settings/installations) で **Mend Renovate** の Configure を開き、All repositories または選択済みの `kumakumapon/stack-chan` を確認する。
2. [Mendのリポジトリ別ジョブ](https://developer.mend.io/github/kumakumapon/stack-chan) で最新ジョブの日時・結果と、`develop` の設定を読めたかを確認する。
3. [Dependency Dashboard](https://github.com/kumakumapon/stack-chan/issues?q=is%3Aissue+%22Dependency+Dashboard%22+in%3Atitle) と [RenovateのPR履歴](https://github.com/kumakumapon/stack-chan/pulls?q=is%3Apr+author%3Aapp%2Frenovate) を照合する。

2026-12-12時点で公開Dashboard・更新PRは各0件。GitHub連携から見えるインストール一覧は
接続中のAppに限定され、Mendのジョブ履歴にはログインが必要だった。管理者は上記の1、2で確認する。

### 定期監査

[Dependency audit](https://github.com/kumakumapon/stack-chan/actions/workflows/dependency-audit.yml) は
毎週月曜07:17 JSTに `develop` の3つのlockfileを読み、監査結果をジョブのSummaryに出す。
手動実行にも対応する。High / Criticalまたは監査の取得失敗でジョブを失敗にする。
各領域の詳細はログ、TypeDoc最新版の要求範囲とRenovateの公開履歴件数はSummaryで確認する。
Dashboard・PRはクローズ済みも数える。Appの対象と最終実行日時はMendで照合する。

### Firmware 開発依存の監査

2026-12-01に `cross-spawn` を7.1.2へ更新した。音声素材の生成に使う `@google-cloud/text-to-speech` は
Node 22対応の7.2.0へ更新し、`google-gax` 6系から旧 `rimraf` / `glob` への依存を解消した。
ローカルgRPCで生成スクリプトと同じ日本語の `synthesizeSpeech` 要求と `audioContent` の受信を確認した。

2026-12-12にWebのjsdom経由とGatewayの直接依存の `ws` を8.23.2へ更新した。
両領域で検出されたHighを解消し、更新後は両方とも0件。[wsの勧告](https://github.com/advisories/GHSA-37g9-w4hg-h9qr)

同日のFirmwareはHigh・Critical 0件、Moderate 3件。
`minimatch` の2件の勧告が `typedoc` と `typedoc-plugin-markdown` にも伝播している。
TypeDoc 0.28.20の要求範囲は `^10.2.5`。両方に対応した版は11.0.8以降である。
[globpartsの勧告](https://github.com/advisories/GHSA-g3hv-75wg-m249) ・ [escapeの勧告](https://github.com/advisories/GHSA-c859-jr93-m5j4)
TypeDocが修正版を許容した時点で更新し、`firmware` で `npm ls minimatch` と
`npm run generate-apidoc` を確認する。CIの監査基準は `--audit-level=high`。

## 次回リリースでの整理

`.changeset/`はリリース凍結時にまとめてレビュー・消費する履歴であり、現在の対応機能一覧ではない。
`ministack-event-stream.md`、`hermes-desktop-investigation.md`などの追加記録と
`retire-ministack-hermes-desktop.md`の廃止記録を照合し、削除済みの機能を新機能として案内しない。
相殺した理由と対象をリリースノートに記録してから消費する。履歴だけを先に削除しない。
[リリース手順](release-flow_ja.md)も参照する。

ルートの`REVIEW_firmware-rearch_ja.md`は対応分類済みの過去レビューとして保存する。
現在の実装と実機残件は[実装状況](../IMPLEMENTATION_STATUS_ja.md)とGitHub Issuesを参照する。
`firmware/package.json`のrepository / bugs / homepageは、このforkの`kumakumapon/stack-chan`を案内する。
