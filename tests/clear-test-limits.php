<?php
declare(strict_types=1);
if (PHP_SAPI !== 'cli') exit(1);
$config = require dirname(__DIR__) . '/.test-runtime/test-config.php';
$settings = $config['db'];
if ($settings['host'] !== '127.0.0.1' || $settings['port'] !== 3317 || !preg_match('/^calendar_test_[0-9a-f]{12}$/D', $settings['name'])) exit(1);
$pdo = new PDO('mysql:host=127.0.0.1;port=3317;dbname=' . $settings['name'], $settings['user'], $settings['password'], [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION]);
$pdo->exec('DELETE FROM calendar_login_limits');
echo "Local test rate limits cleared.\n";
