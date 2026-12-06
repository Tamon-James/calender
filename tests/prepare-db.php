<?php
declare(strict_types=1);
if (PHP_SAPI !== 'cli') exit(1);
$pdo = new PDO('mysql:host=127.0.0.1;port=3317;charset=utf8mb4', 'root', '', [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION]);
$name = 'calendar_test_' . bin2hex(random_bytes(6));
$pdo->exec('CREATE DATABASE ' . $name . ' CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci');
$pdo->exec('USE ' . $name);
$pdo->exec(file_get_contents(dirname(__DIR__) . '/database/schema.sql'));
$config = ['db' => ['host' => '127.0.0.1', 'port' => 3317, 'name' => $name, 'user' => 'root', 'password' => ''], 'app_origin' => 'http://127.0.0.1:8015', 'secure_cookies' => false];
file_put_contents(dirname(__DIR__) . '/.test-runtime/test-config.php', "<?php\nreturn " . var_export($config, true) . ";\n");
echo "Isolated test database prepared.\n";
