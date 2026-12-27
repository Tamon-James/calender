<?php
declare(strict_types=1);
if (PHP_SAPI !== 'cli') exit(1);
$root = dirname(__DIR__);
$mode = $argv[1] ?? '';
if ($mode === 'prepare') {
    $pdo = new PDO('mysql:host=127.0.0.1;port=3317;charset=utf8mb4', 'root', '', [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION]);
    $name = 'calendar_test_' . bin2hex(random_bytes(6));
    $pdo->exec('CREATE DATABASE ' . $name . ' CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci');
    $pdo->exec('USE ' . $name);
    $pdo->exec(file_get_contents($root . '/database/schema.sql'));
    $pdo->exec(file_get_contents($root . '/database/add-companion.sql'));
    $pdo->exec(file_get_contents($root . '/database/add-companion-requests.sql'));
    $pdo->exec(file_get_contents($root . '/database/add-companion-shifts.sql'));
    $settings = ['db' => ['host' => '127.0.0.1', 'port' => 3317, 'name' => $name, 'user' => 'root', 'password' => ''], 'app_origin' => 'https://localhost:8443', 'secure_cookies' => true, 'companion_prototype' => true];
    file_put_contents($root . '/.test-runtime/companion-config.php', '<?php return ' . var_export($settings, true) . ';');
    echo json_encode(['ok' => true]);
    exit;
}
$input = json_decode(stream_get_contents(STDIN), true) ?? [];
$settings = require $root . '/.test-runtime/companion-config.php';
if ($settings['db']['host'] !== '127.0.0.1' || $settings['db']['port'] !== 3317 || !preg_match('/^calendar_test_[a-f0-9]+$/D', $settings['db']['name'])) exit(1);
$pdo = new PDO('mysql:host=127.0.0.1;port=3317;dbname=' . $settings['db']['name'], 'root', '', [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION, PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC]);
if ($mode === 'reset-limits') {
    $pdo->exec('DELETE FROM calendar_login_limits');
} elseif ($mode === 'seed-owner') {
    $pdo->prepare('INSERT INTO calendar_users (id, username, password_hash) VALUES (1, ?, ?)')->execute([$input['username'], password_hash($input['password'], PASSWORD_DEFAULT)]);
} elseif ($mode === 'expire-session') {
    if (!preg_match('/^[a-zA-Z0-9,-]+$/D', $input['session'] ?? '')) exit(1);
    ini_set('session.use_cookies', '0');
    session_save_path($root . '/.test-runtime/sessions');
    session_id($input['session']);
    session_start();
    $_SESSION['last_seen'] = time() - 43201;
    session_write_close();
} elseif ($mode === 'simulate-carry') {
    $from = (new DateTimeImmutable('today', new DateTimeZone('Asia/Tokyo')))->modify('-3 days');
    $pdo->prepare('UPDATE calendar_users SET todo_carry_from = ? WHERE id = 1 AND todo_carry_from IS NOT NULL')->execute([$from->format('Y-m-d')]);
} elseif ($mode === 'expire-token') {
    $pdo->prepare('UPDATE calendar_remember_tokens SET expires_at = ? WHERE selector = ?')->execute([time() - 1, $input['selector']]);
} elseif ($mode === 'token') {
    $q = $pdo->prepare('SELECT token_hash, expires_at FROM calendar_remember_tokens WHERE selector = ?');
    $q->execute([$input['selector']]);
    echo json_encode($q->fetch() ?: null);
    exit;
} else exit(1);
echo json_encode(['ok' => true]);
