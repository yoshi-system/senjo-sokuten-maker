# 公開とRelease手順

## 公開前のGitHub設定

リポジトリを公開する前後に、管理者がGitHubで以下を確認します。

- `main` のbranch protection: force pushと削除を禁止し、Pull Request経由と必須checkの通過を要求する。必須checkは `kernel`、`linux-regression`、`windows-edge`、`analyze` を推奨
- Actions: 外部forkからのPull Requestではworkflow実行に承認を要求する
- Secret scanningとpush protectionを有効化する
- Private vulnerability reportingを有効化する
- Dependabotのversion updatesとsecurity updatesを有効化する
- Code scanningの結果をPull Requestで確認できることを確認する

ソースのMIT公開と生成HTMLの配布は別の判断です。生成HTMLを配布する場合は、同一commitでOCCTを固定ソースから再構築し、`npm run check`、回帰テスト、オフラインbrowser test、再リンク検証を完了してから配布します。再リンク検証はmacOS・Linuxでは `sh scripts/occt-iges/verify-relink.sh`、Windowsでは `scripts\occt-iges\verify-relink.ps1` を実行します。

## Releaseの作り方

1. `package.json` の `version` を公開版に合わせ、`main` へマージする
2. 公開commitへ `v1.0.0` のような `v<version>` タグを付ける
3. タグをpushする

```sh
git tag -a v1.0.0 -m "senjo-sokuten-maker v1.0.0"
git push origin v1.0.0
```

タグのpushで [Release workflow](../.github/workflows/release.yml) が動きます。workflowは固定ソースからOCCT WASMを再構築し、HTMLを生成してSHA-256を記録し、テストとオフラインbrowser testを実行し、`senjo-sokuten-maker.html` と `release-notes.md` をGitHub Releaseへ登録します。artifact provenanceも生成します。

tag名と `package.json` の `version` が一致しない場合は失敗します。公開済みReleaseを差し替える場合も同じ手順で検証し直してください。診断用のrelink probeを適用した生成物は配布しません。
