# 検証

## JavaScript

```text
node --check public_html/app.js
node --check public_html/store.js
node --test tests/calendar.test.cjs
```

## PHP構文

```powershell
Get-ChildItem app,public_html,database,tests -Filter *.php -Recurse | ForEach-Object { & C:/xampp/php/php.exe -l $_.FullName }
```

## MySQL APIの統合テスト

このテストはWindowsのXAMPP実行ファイルを利用するローカル開発用です。本番サーバーにはアップロードしません。PHP 8.2.12、MariaDB 10.4.32で実行しました。

テストDBは作業フォルダーの `.test-runtime/mysql` に分離し、localhostの3317番ポートだけで起動します。既存XAMPPのDBディレクトリや3306番ポートを使用しません。テスト用ログイン情報は本番で使用しないでください。

初回のみ、テストデータディレクトリを作成します。

```powershell
New-Item -ItemType Directory -Path .test-runtime -Force
& C:/xampp/mysql/bin/mysql_install_db.exe --datadir="ここを作業フォルダーの絶対パス/.test-runtime/mysqlに置換" --port=3317 --silent
```

別ターミナルでテストDBを起動します。

```powershell
& C:/xampp/mysql/bin/mysqld.exe --no-defaults --basedir=C:/xampp/mysql --datadir="ここを作業フォルダーの絶対パス/.test-runtime/mysqlに置換" --port=3317 --bind-address=127.0.0.1 --console
```

テストDBと設定を生成します。毎回ランダムな `calendar_test_...` のDBを作り、既存DBを削除しません。

```powershell
& C:/xampp/php/php.exe tests/prepare-db.php
```

別ターミナルで検証用PHPサーバーを起動します。

```powershell
$env:CALENDAR_CONFIG = (Resolve-Path .test-runtime/test-config.php).Path
& C:/xampp/php/php.exe -S 127.0.0.1:8015 -t public_html
```

APIテストを実行します。

```text
node tests/api.integration.mjs
```

未認証アクセス拒否、CLIアカウント作成・入力検証・既存アカウント保護、Web登録APIの廃止、CSRF、Cookie属性、ログイン（ユーザー名の前後の半角・全角空白を補正し、内部空白・大小文字・パスワードは保持）、CRUD、UTF-8メモ・絵文字、タイトルなし、版競合、URL検証、取り込み重複・トランザクション、パスワード変更、セッション失効、ログイン試行制限を確認します。

最後の試行制限テストにより検証アカウントは一時的にログイン制限されます。画面確認を続ける場合だけ `php tests/clear-test-limits.php` を実行できます。このスクリプトはlocalhost・3317番・テストDB名の組み合わせ以外では処理しません。

再実行は新しいテストDBを `prepare-db.php` で作成してから行います。終了後は二つの検証用サーバーを停止します。`.test-runtime` にはテスト情報が入るため公開・配布対象に含めません。

## 実画面で確認した内容

- ログインから予定表示、Ctrl+SでMySQL保存、再読込後の保持
- Alt+Mで編集中のメモへ移動、一覧でMから直接メモ編集
- スマホ幅の設定とログアウト
- 既存の矢印キー操作、日付選択枠、スマホの固定カレンダー

カスタム色のブラウザテストは [専用アクセスのローカル試作](COMPANION.md) と同じPHP・テストDB・HTTPSの準備をしてから、`node tests/custom-palette.browser.mjs` を実行します。ChromiumのPC幅と320pxのタッチ操作で、追加・再利用・アカウント分離・保存済みの予定に影響しない除外を確認します。

本番PHP 8.5・コアサーバーの実DBでの接続確認は設置時に行ってください。
