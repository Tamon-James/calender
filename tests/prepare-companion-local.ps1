param([switch]$NoOwner)
$ErrorActionPreference = 'Stop'
$OutputEncoding = [Text.UTF8Encoding]::new($false)
$taskRoot = (Resolve-Path "$PSScriptRoot/..").Path.Replace('\', '/')
$taskPhp = 'C:/xampp/php/php.exe'
Set-Location $taskRoot
New-Item -ItemType Directory -Path .test-runtime/sessions -Force | Out-Null
& $taskPhp tests/companion-fixture.php prepare
if ($LASTEXITCODE -ne 0) { throw 'テストDBの作成に失敗しました。127.0.0.1:3317の分離DBを起動してください。' }
$taskApacheConfig = @"
ServerRoot "C:/xampp/apache"
Listen 127.0.0.1:8443
ServerName localhost
PidFile "$taskRoot/.test-runtime/apache.pid"
ErrorLog "$taskRoot/.test-runtime/apache-error.log"
LoadModule authz_core_module modules/mod_authz_core.so
LoadModule authz_host_module modules/mod_authz_host.so
LoadModule dir_module modules/mod_dir.so
LoadModule mime_module modules/mod_mime.so
LoadModule env_module modules/mod_env.so
LoadModule headers_module modules/mod_headers.so
LoadModule ssl_module modules/mod_ssl.so
LoadModule socache_shmcb_module modules/mod_socache_shmcb.so
LoadFile "C:/xampp/php/php8ts.dll"
LoadFile "C:/xampp/php/libsqlite3.dll"
LoadModule php_module "C:/xampp/php/php8apache2_4.dll"
PHPINIDir "C:/xampp/php"
DocumentRoot "$taskRoot/public_html"
DirectoryIndex index.html
TypesConfig conf/mime.types
SetEnv CALENDAR_CONFIG "$taskRoot/.test-runtime/companion-config.php"
php_value session.save_path "$taskRoot/.test-runtime/sessions"
<Directory "$taskRoot/public_html">
Require local
AllowOverride All
</Directory>
<FilesMatch "\.php$">
SetHandler application/x-httpd-php
</FilesMatch>
SSLEngine on
SSLCertificateFile "C:/xampp/apache/conf/ssl.crt/server.crt"
SSLCertificateKeyFile "C:/xampp/apache/conf/ssl.key/server.key"
"@
[System.IO.File]::WriteAllText("$taskRoot/.test-runtime/apache.conf", $taskApacheConfig)
& C:/xampp/apache/bin/httpd.exe -t -f "$taskRoot/.test-runtime/apache.conf"
if ($LASTEXITCODE -ne 0) { throw 'Apache設定の確認に失敗しました。' }
if (!$NoOwner) {
    $taskName = Read-Host 'テスト用本人ユーザー名（本番とは別の名前）'
    if ($taskName -notmatch '^[a-zA-Z0-9_-]{1,64}$') { throw 'ユーザー名は英数字・_・-で入力してください。' }
    $taskSecret = Read-Host '新しいテスト用本人パスワード（12〜72バイト。本番のパスワードは使わない）' -AsSecureString
    $taskPtr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($taskSecret)
    try {
        $taskPlain = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($taskPtr)
        $taskLength = [Text.Encoding]::UTF8.GetByteCount($taskPlain)
        if ($taskLength -lt 12 -or $taskLength -gt 72) { throw 'パスワードは12〜72バイトで入力してください。' }
        @{username=$taskName; password=$taskPlain} | ConvertTo-Json -Compress | & $taskPhp tests/companion-fixture.php seed-owner
        if ($LASTEXITCODE -ne 0) { throw 'テスト用本人アカウントの作成に失敗しました。' }
    } finally {
        [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($taskPtr)
        $taskPlain = $null
        $taskSecret.Dispose()
    }
}
Write-Output 'ローカル試作用DBとHTTPS設定を用意しました。専用アカウントは本人ログイン後の設定画面から作成してください。'
