<?php
declare(strict_types=1);
require_once __DIR__ . '/validation.php';
require_once __DIR__ . '/companion-auth.php';
require_once __DIR__ . '/owner-auth.php';

function respond(array $data, int $status = 200): never
{
    http_response_code($status);
    echo json_encode($data, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_THROW_ON_ERROR);
    exit;
}

function config(): array
{
    static $config;
    if ($config !== null) return $config;
    $path = getenv('CALENDAR_CONFIG') ?: dirname(__DIR__) . '/config.local.php';
    if (!is_file($path)) respond(['error' => 'サーバーの接続設定が未完了です。database/README.mdの設置手順をご確認ください。'], 503);
    $config = require $path;
    if (!is_array($config) || empty($config['app_origin']) || empty($config['db']['name'])) throw new RuntimeException('Invalid configuration');
    return $config;
}

function db(): PDO
{
    static $pdo;
    if ($pdo) return $pdo;
    $settings = config()['db'];
    $pdo = new PDO('mysql:host=' . $settings['host'] . ';port=' . (int) ($settings['port'] ?? 3306) . ';dbname=' . $settings['name'] . ';charset=utf8mb4', $settings['user'], $settings['password'], [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION, PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC, PDO::ATTR_EMULATE_PREPARES => false]);
    return $pdo;
}

function start_session(): void
{
    $settings = config();
    $secure = $settings['secure_cookies'] ?? true;
    if ($secure && (empty($_SERVER['HTTPS']) || $_SERVER['HTTPS'] === 'off')) respond(['error' => 'HTTPSのURLでアクセスしてください。'], 400);
    ini_set('session.use_strict_mode', '1');
    ini_set('session.use_only_cookies', '1');
    ini_set('session.gc_maxlifetime', '43200');
    session_name('calendar_session');
    session_set_cookie_params(['lifetime' => 0, 'path' => rtrim(str_replace('\\', '/', dirname($_SERVER['SCRIPT_NAME'])), '/') . '/', 'secure' => $secure, 'httponly' => true, 'samesite' => 'Strict']);
    session_start();
    if (isset($_SESSION['user_id']) && (time() - ($_SESSION['last_seen'] ?? 0) > 43200 || time() - ($_SESSION['created'] ?? 0) > 604800)) {
        $_SESSION = [];
        session_regenerate_id(true);
    }
    $_SESSION['csrf'] ??= bin2hex(random_bytes(32));
    // Never choose one of two conflicting persistent account identities.
    if (isset($_COOKIE['calendar_owner_remember'], $_COOKIE['calendar_remember'])) {
        forget_owner_browser();
        forget_browser();
        $_SESSION = ['csrf' => bin2hex(random_bytes(32))];
        session_regenerate_id(true);
        return;
    }
    if (empty($_SESSION['user_id'])) restore_owner_remember();
    if (companion_enabled() && empty($_SESSION['user_id'])) restore_remember();
}

function body(): array
{
    if (!str_starts_with(strtolower($_SERVER['CONTENT_TYPE'] ?? ''), 'application/json')) respond(['error' => 'JSON形式で送信してください。'], 415);
    $stream = fopen('php://input', 'rb');
    $raw = stream_get_contents($stream, 4194305);
    if (strlen($raw) > 4194304) respond(['error' => '送信データが大きすぎます。分割してください。'], 413);
    try { $data = json_decode($raw, true, 64, JSON_THROW_ON_ERROR); }
    catch (JsonException) { respond(['error' => 'JSONが不正です。'], 400); }
    if (!is_array($data)) respond(['error' => 'データが不正です。'], 400);
    return $data;
}

function check_csrf(): void
{
    $origin = $_SERVER['HTTP_ORIGIN'] ?? '';
    if ($origin !== '' && !hash_equals(rtrim(config()['app_origin'], '/'), $origin)) respond(['error' => '送信元が一致しません。'], 403);
    $token = $_SERVER['HTTP_X_CSRF_TOKEN'] ?? '';
    if (hash_equals($_SESSION['csrf'], $token)) return;
    $adding = in_array($_GET['action'] ?? '', ['save', 'todo-save', 'companion-preview', 'companion-add'], true);
    if ($adding && $origin !== '' && ($_SESSION['user_id'] ?? null) === 2 && isset($_SESSION['restored_csrf_hash'])
        && hash_equals($_SESSION['restored_csrf_hash'], hash('sha256', $token))) {
        respond(['code' => 'companion_session_restored', 'error' => 'ログインを復元しました。まだ保存されていません。'], 403);
    }
    respond(['error' => 'セッションを更新して再ログインしてください。'], 403);
}

function owner(): ?array
{
    if (empty($_SESSION['user_id'])) return null;
    $query = db()->prepare('SELECT * FROM calendar_users WHERE id = ?');
    $query->execute([$_SESSION['user_id']]);
    $user = $query->fetch();
    if (!$user || (int) $user['session_version'] !== ($_SESSION['session_version'] ?? 0) || (!companion_enabled() && (int) $user['id'] !== 1)) {
        if (companion_enabled() || isset($_COOKIE['calendar_remember'])) forget_browser();
        forget_owner_browser();
        $_SESSION = ['csrf' => bin2hex(random_bytes(32))];
        session_regenerate_id(true);
        return null;
    }
    if ((int) $user['id'] === 1 && isset($_SESSION['owner_remember_selector']) && !valid_owner_remember($user)) {
        forget_owner_browser();
        $_SESSION = ['csrf' => bin2hex(random_bytes(32))];
        session_regenerate_id(true);
        return null;
    }
    if (companion_enabled() && (int) $user['id'] !== 1) {
        $valid = (int) $user['id'] === 2 && (bool) $user['companion_enabled'];
        if (isset($_SESSION['remember_selector'])) {
            $q = db()->prepare('SELECT expires_at FROM calendar_remember_tokens WHERE selector = ? AND user_id = ? AND session_version = ?');
            $q->execute([$_SESSION['remember_selector'], $user['id'], $user['session_version']]);
            $valid = $valid && (int) $q->fetchColumn() > time() && !empty($_COOKIE['calendar_remember']);
        }
        if (!$valid) { forget_browser(); $_SESSION = ['csrf' => bin2hex(random_bytes(32))]; session_regenerate_id(true); return null; }
    }
    $_SESSION['last_seen'] = time();
    return $user;
}

function authenticate(array $user): void
{
    session_regenerate_id(true);
    $_SESSION = ['user_id' => (int) $user['id'], 'session_version' => (int) $user['session_version'], 'last_seen' => time(), 'created' => time(), 'csrf' => bin2hex(random_bytes(32))];
}

function rate_limit(string $name): void
{
    $pdo = db();
    $pdo->beginTransaction();
    try {
        $key = hash('sha256', $name . '|' . ($_SERVER['REMOTE_ADDR'] ?? 'unknown'));
        $query = $pdo->prepare('INSERT IGNORE INTO calendar_login_limits (bucket, attempts, window_start) VALUES (?, 0, ?)');
        $query->execute([$key, time()]);
        $query = $pdo->prepare('SELECT attempts, window_start FROM calendar_login_limits WHERE bucket = ? FOR UPDATE');
        $query->execute([$key]);
        $limit = $query->fetch();
        $expired = time() - (int) $limit['window_start'] >= 900;
        if (!$expired && (int) $limit['attempts'] >= 20) {
            $pdo->rollBack();
            header('Retry-After: 900');
            respond(['error' => '試行回数が多すぎます。15分後にお試しください。'], 429);
        }
        $query = $pdo->prepare('UPDATE calendar_login_limits SET attempts = ?, window_start = ? WHERE bucket = ?');
        $query->execute([$expired ? 1 : (int) $limit['attempts'] + 1, $expired ? time() : $limit['window_start'], $key]);
        $pdo->exec('DELETE FROM calendar_login_limits WHERE window_start < ' . (time() - 86400));
        $pdo->commit();
    } catch (Throwable $error) { if ($pdo->inTransaction()) $pdo->rollBack(); throw $error; }
}

function event_row(array $row): array
{
    $item = ['id' => $row['id'], 'title' => $row['title'], 'date' => $row['start_date'], 'endDate' => $row['end_date'], 'time' => $row['start_time'], 'endTime' => $row['end_time'], 'color' => $row['color'], 'note' => $row['note'], 'links' => json_decode($row['links_json'], true, 64, JSON_THROW_ON_ERROR), 'version' => (int) $row['version']];
    if (companion_enabled() && isset($row['created_by'])) $item['creatorId'] = (int) $row['created_by'];
    return $item;
}

function insert_event(array $item, int $userId): void
{
    $query = db()->prepare('INSERT INTO calendar_events (user_id, id, title, start_date, end_date, start_time, end_time, color, note, links_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
    $query->execute([$userId, $item['id'], $item['title'], $item['date'], $item['endDate'], $item['time'], $item['endTime'], $item['color'], $item['note'], json_encode($item['links'], JSON_UNESCAPED_UNICODE | JSON_THROW_ON_ERROR)]);
}
