# コアサーバー向けデータベース・設置手順

PHP 8.5とコアサーバーのMySQL（MariaDB互換環境を含む）を使用する、一人用カレンダーです。管理用PHPコマンドで一人だけアカウントを作成し、以後の一般向け新規登録はありません。

## 今回のアカウントをSSHなしで登録する

この作業フォルダーの account.personal.sql は、指定されたアカウント専用の登録SQLです。パスワードはハッシュ化済みです。このファイルは汎用の配布ZIPには含めていません。

1. コアサーバーのphpMyAdminを開き、カレンダー用のデータベースを選択します。
2. 初回は schema.sql を「インポート」してテーブルを作成します。
3. 続けて account.personal.sql を「インポート」します。ファイルの編集は不要です。
4. カレンダーのログイン画面で「接続を再確認」を押し、指定したユーザー名・パスワードを入力します。ユーザー名の途中には半角スペースがあります。
5. ログイン後は「設定」で12〜72バイトの新しいパスワードへ変更してください。

既存アカウントがある場合、登録SQLは重複エラーで停止し、既存のパスワードや予定を変更しません。SQLを公開フォルダーへアップロードする必要はありません。ファイルを置くだけではDBには反映されず、phpMyAdminでのインポートが必要です。以下のSSHによる手順4は実施不要です。

## Todo機能の追加（既存の設置環境）

phpMyAdminでカレンダー用DBを選び、「SQL」タブへ add-todos.sql の内容を貼り付けて実行してください。既存の予定・アカウントを削除しません。新規設置では schema.sql に含まれるため追加実行は不要です。

その後、public_html と app の更新ファイルをサーバーへ反映してください。Todoは日付ごとにDBへ保存されます。予定のJSON書き出しにはTodoを含めません。Todoを含むバックアップはphpMyAdminからDBをエクスポートしてください。

持ち越し設定を既存DBに追加する場合は、バックアップを取り、calendar_users に todo_carry_from 列がまだない場合のみ [add-todo-carry.sql](add-todo-carry.sql) を1回実行します。新規設置では schema.sql に含まれます。未移行の環境では設定欄を表示せず、従来のTodo操作を維持します。日付の判定は日本時間で、本人の画面からの読込時に処理するため、定期実行の設定は不要です。

## ちょうちん専用アクセスの追加・更新

この機能は既定では無効です。ローカルのHTTPS・テスト用DBでの導入手順は [専用アクセスの試作ガイド](../tests/COMPANION.md) を参照してください。初回は `add-companion.sql`、続けて `add-companion-requests.sql` を各1回適用します。既に専用アクセスを導入している場合は後者だけを実行してください。コードを反映する前にDBをバックアップし、必要なSQLを適用します。Todo持ち越しは別の設定で、専用アクセスを有効にしなくても使えます。

## 必要なもの

| 項目 | 設定内容 |
|---|---|
| 公開URL | HTTPSの専用ドメインまたはサブドメインを推奨 |
| PHP | 8.5、pdo_mysql・mbstring・session・json・opensslが利用可能な状態 |
| データベース | MySQL 8系、またはMariaDB 10.4以降で扱えるInnoDB・utf8mb4 |
| 接続情報 | DBホスト、ポート、DB名、DBユーザー名、DBパスワード |
| 管理操作 | コアサーバー管理画面、phpMyAdmin、ファイルアップロード手段 |
| 初期設定 | サーバーのSSHで管理用PHPコマンドを実行 |

コアサーバーの契約プランにより画面・ディレクトリ構成が異なります。DB名・ユーザー名の接頭辞を含め、管理画面に表示された値をそのまま使用してください。DBパスワードとアプリのログインパスワードは別のものです。

## ファイル一覧

| ファイル | 用途 |
|---|---|
| schema.sql | 必須テーブルの作成。既存テーブルを削除しません |
| create-user.php | 初期アカウントをDBへ作成（CLI専用、既存アカウントは変更しません） |
| password-hash.php | パスワード紛失時に使うハッシュの生成（CLI専用） |
| reset-password.sql | 紛失時のパスワード再設定と全セッション無効化 |
| ../config.example.php | DB接続設定の雛形 |

## 1. DBを作成する

コアサーバー管理画面でアプリ専用のMySQLデータベースを作成し、接続情報を控えます。外部PCから直接DBへ接続する構成ではなく、コアサーバー内のPHPからDBへ接続します。

phpMyAdminで作成したDBを選択し、`schema.sql` をインポートしてください。SQLに `CREATE DATABASE` や `USE` は含めていません。必ず専用DBが選択されていることを確認します。

作成されるテーブルは次の通りです。

- `calendar_users`：ログインユーザー、パスワードハッシュ、変更番号、セッション失効番号
- `calendar_events`：予定名、開始・終了日、時刻、色、メモ、URL配列、版番号
- `calendar_login_limits`：ログイン・パスワード変更などの連続試行を制限する情報

通常運用に必要なDB権限はこれらのテーブルのSELECT・INSERT・UPDATE・DELETEです。テーブル作成時のみCREATE・INDEX等も必要です。レンタルサーバーの権限設定が固定の場合はその仕様に従います。

## 2. 公開ファイルと秘密情報を分離する

基本配置は以下です。Web公開ルートは必ず `public_html` にします。

```text
設置先/
  config.local.php
  app/
    bootstrap.php
    validation.php
    .htaccess
  database/
    schema.sql
    create-user.php
    ...
  public_html/
    index.html
    app.js
    calendar-core.js
    store.js
    style.css
    api.php
    .htaccess
```

`public_html` の中身だけをWeb公開してください。`app`・`database`・`config.local.php`・`tests`・`.test-runtime`を公開ディレクトリに入れないでください。検証用の `.test-runtime` と `tests` は本番へアップロード不要です。

コアサーバー側で公開先が `public_html/ドメイン名` などに固定され、上記の並びにできない場合は、非公開領域に `calendar-private/app` と `calendar-private/config.local.php` を置き、公開用 `api.php` 冒頭の `$privateRoot` をその絶対パスに変更してください。

```php
$privateRoot = '/実際の非公開絶対パス/calendar-private';
```

`app/bootstrap.php` はこの非公開領域直下の `config.local.php` を読みます。環境変数を設定できる場合は `CALENDAR_PRIVATE_DIR` で同じ絶対パスを指定できます。既存ドメインのPHP設定用 `.htaccess` がある場合は上書きせず、配布ファイルの設定を併合してください。

## 3. 接続設定を作る

`config.example.php` を `config.local.php` として非公開領域へコピーし、値を設定します。UTF-8、BOMなしで保存してください。

```php
<?php
declare(strict_types=1);
return [
    'db' => [
        'host' => '管理画面のDBホスト',
        'port' => 3306,
        'name' => '管理画面のDB名',
        'user' => '管理画面のDBユーザー',
        'password' => '管理画面のDBパスワード',
    ],
    'app_origin' => 'https://calendar.example.com',
    'secure_cookies' => true,
];
```

`app_origin` はブラウザーで実際にアクセスする「スキーム＋ホスト＋必要ならポート」のみです。末尾のパスは含めません。例：`https://example.com/calendar/` で使う場合も `https://example.com` です。wwwの有無も合わせます。

本番では `secure_cookies` は `true` のままにし、HTTPSでアクセスします。HTTPからHTTPSへの転送はコアサーバーのドメイン設定で有効にしてください。プロキシ等の影響でPHPがHTTPSを認識しない場合はサーバー設定を確認し、本番のCookie設定をfalseにして回避しないでください。

## 4. 管理コマンドでアカウントを作る

サーバーへSSHで接続し、非公開領域の app・database・config.local.php があるディレクトリへ移動します。Bashで次を実行してください。my_calendar は希望のユーザー名へ変更します。パスワードは入力しても表示されず、コマンド履歴にも直接記録しません。

```bash
read -rs -p 'Password: ' calendar_password
printf '\n'
printf '%s' "$calendar_password" | php database/create-user.php my_calendar
unset calendar_password
```

Web用とは別に、SSHの php -v でCLIのPHPバージョンを確認してください。PHP 8.2以上とpdo_mysqlが必要です。別の実行ファイルを利用する場合は、コマンドの php をその実際のパスへ置き換えます。

- ユーザー名：半角英数字、アンダースコア、ピリオド、ハイフン、3〜64文字
- パスワード：12〜72バイト。末尾に改行を付けず標準入力へ渡します
- 成功時は Account created. と表示されます
- 既存アカウントがある場合は失敗として終了し、ユーザー・パスワード・予定を変更しません
- 設定ファイルの場所を変更する場合は CALENDAR_CONFIG 環境変数に絶対パスを指定します。通常は database の親にある config.local.php を使用します
- 秘密トークンの発行・設定は不要です。以前の設定に setup_token_hash が残っていても使用しませんので削除できます

このコマンドはサーバー上で実行します。PHP・SQLファイルをファイルマネージャーへ置くだけでは実行されません。SSHが利用できない場合は、この手順を実行するための管理用シェルの利用可否を契約環境で確認してください。

## 5. ブラウザーでログインする

HTTPSの公開URLを開き、作成したユーザー名とパスワードでログインします。Web上の新規登録画面・登録APIはありません。アカウント作成前は案内を表示し、ログインを無効にします。作成後は「接続を再確認」を押してください。

## 6. 以前の予定を移行する

同じブラウザー・同じ配信元に旧予定がある場合、ログイン後に「設定」→「旧ブラウザー予定を取り込む」を選択します。

localhostから本番URLへ移る場合は配信元が異なります。以前のURLをこの新版で開き、ログイン画面の「旧ブラウザー予定を書き出す」でJSONをダウンロードしてください。PHP接続が未設定でもこの書き出しはできます。その後、本番URLでログインし、「設定」→「JSONファイルを取り込む」で読み込みます。

同じIDの予定は上書きせずスキップします。途中で通信が切れた場合も同じファイルで再試行できます。取り込み元のlocalStorageは自動削除しません。サーバー側で保存・再読込を確認してから、必要に応じて旧ブラウザーのデータを整理してください。

## 保存・同期・競合

予定の正本はMySQLです。画面を開いたときに読み込み、保存時は変更した予定のみを送信します。別タブ・端末から戻った際は間隔を空けて変更番号を確認し、未変更なら予定全体を再送しません。常時ポーリングはしません。今すぐ更新するには画面の再読込ボタンを使います。

同じ予定が別端末で更新されていた場合は409エラーで保存を止め、入力内容を編集画面に残します。メモをコピーするか控えてから編集を閉じ、再読込して最新版へ反映してください。通信断でもローカル保存へ自動切替しません。保存に失敗した場合は成功として表示しません。

セッションは最大12時間の無操作、または作成から7日で失効します。サーバー側のセッション保存設定により早く失効する場合があります。認証切れの場合は再ログイン後に編集を再開できます。ブラウザー終了でもCookieが失われる場合があります。

## バックアップとパスワードの復旧

予定のバックアップは「設定」→「予定をJSONで書き出す」で取得できます。アカウントを含む完全なバックアップはphpMyAdminから専用DBをエクスポートします。運用開始後はコアサーバー側のバックアップ設定も確認してください。

通常のパスワード変更はアプリの「設定」で行います。他端末のセッションも無効になります。

ログインパスワードを忘れた場合は、管理者として秘密入力からハッシュを作り、`reset-password.sql` のプレースホルダーをそのハッシュで置き換え、phpMyAdminで実行します。パスワードそのものをSQLに書かないでください。SSHのBash等では次のように入力を表示せずハッシュ化できます。

```bash
read -rs -p 'New password: ' calendar_password
printf '%s' "$calendar_password" | php database/password-hash.php
unset calendar_password
```

`reset-password.sql` は手動復旧専用です。`schema.sql` と一緒に実行しないでください。

## 設置後の確認

1. 未ログイン状態で `api.php?action=events` にアクセスすると401になる。
2. 管理コマンドの再実行で既存アカウントを上書きできず、Webから新規登録できない。
3. PCで色・複数日・メモ・URLのある予定を保存し、スマホで同じアカウントから確認できる。
4. 再読み込みで予定が保持される。
5. ログアウト後は予定APIへアクセスできない。
6. 同じ予定を二つのブラウザーで編集し、後から古い版を保存すると競合エラーになる。
7. `config.local.php` や `database/schema.sql` が公開URLから取得できない。

## エラーの見方

| 表示・状態 | 確認する内容 |
|---|---|
| PHP APIに接続できない | 静的サーバーではなくPHP実行環境か。api.phpが同じディレクトリにあるか |
| 接続設定が未完了 | 非公開領域のconfig.local.phpとapi.phpのprivateRoot |
| サーバー処理に失敗 | DB名・ホスト・権限・schema.sql実行・PHPモジュール。PHPエラーログも確認 |
| 送信元が一致しない | app_originのhttps、www、ポート |
| 試行回数が多すぎる | 15分後に再試行。同じIPからの連続操作を制限 |
| HTTP 500 | PHPログ、既存.htaccessとの衝突、非公開パスの設定 |

## 検証済み範囲

開発環境ではPHP 8.2.12とMariaDB 10.4.32の独立したテストDBで、CLIアカウント作成、認証、CSRF、予定CRUD、版競合、取り込み、パスワード変更、セッション無効化、試行制限を検証しています。本番はご指定のPHP 8.5を想定していますが、コアサーバーの実アカウントへの配置・接続確認は未実施です。開発環境の古いPHP/MariaDBをそのまま公開しないでください。

## 公式資料

- [コアサーバー：DB作成（V2）](https://help.coreserver.jp/manual/v2/database-create/)
- [コアサーバー：DB作成（V1）](https://help.coreserver.jp/manual/v1/database-create/)
- [コアサーバー：phpMyAdminログイン](https://help.coreserver.jp/manual/v2/phpmyadmin-login/)
- [PHP：password_hash](https://www.php.net/manual/en/function.password-hash.php)
- [PHP：PDO::prepare](https://www.php.net/manual/en/pdo.prepare.php)
- [PHP：セッションCookie設定](https://www.php.net/manual/en/function.session-set-cookie-params.php)

## 本人アカウントのログイン維持（最長30日）

既存DBで `calendar_remember_tokens` がまだ存在しない場合はバックアップ後に `database/add-owner-remember.sql` を実行します。このSQLは `CREATE TABLE IF NOT EXISTS` なので、専用アクセス用の既存テーブルとレコードを保存したまま利用できます。新規設置は `schema.sql` に含まれます。専用アクセスの追加SQLの順序は従来どおりです。

HTTPSでログイン時に「このブラウザでログインを維持する」を選んだ場合のみ、本人専用のSecure/HttpOnly/SameSite=Strict Cookieを固定30日の期限で発行します。DBに保存するのはランダム秘密値のハッシュ・セッション世代・終了時刻です。通常のPHPセッションCookieが消えても復元できます。手動ログアウト、本人のパスワード変更、期限切れで失効し、再ログインしない限り期限を延長しません。未選択時は従来どおりです。テーブル未移行の環境ではチェック欄を非表示にして通常ログインを維持します。

オフラインの閲覧は別途、本人で設定から保存を有効化し、最初の同期を完了させてください。同じブラウザプロファイル内の保存データだけが対象です。ブラウザのデータ消去・プライベートブラウズ・OSによるサイトデータの退避で復元できない場合があります。再接続時にサーバーで本人の認証を再確認し、期限切れ・ログアウト・別アカウントの場合は端末の一覧を削除します。オフライン中はサーバーの失効状態を確認できません。

分離テスト環境（`tests/COMPANION.md`）で `node tests/owner-remember.browser.mjs` を実行すると、ブラウザ全体の終了・同一プロファイルでのオフライン再起動・オンライン再接続・期限固定・ログアウト後の保存済み一覧削除を確認できます。実機のiPhone/Safariでも同じ手順で確認してください。

適用前に対象DBで `SHOW TABLES LIKE 'calendar_remember_tokens';` と `SHOW COLUMNS FROM calendar_remember_tokens;`（テーブルがある場合）を確認します。`selector`, `user_id`, `token_hash`, `session_version`, `expires_at` が必要で、専用アクセス導入済みなら既存の `csrf_hash` を保持します。両アカウントの維持Cookieが同時に残っていた場合はどちらも復元せず、両方を失効させて再ログインを要求します。正常なアカウント切替・ログアウトでも以前の維持Cookieを削除します。
