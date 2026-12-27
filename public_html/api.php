<?php
declare(strict_types=1);
ini_set('display_errors', '0');
header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store');
header('X-Content-Type-Options: nosniff');
header('Referrer-Policy: same-origin');
$privateRoot = getenv('CALENDAR_PRIVATE_DIR') ?: dirname(__DIR__);
require $privateRoot . '/app/bootstrap.php';

try {
    start_session();
    $action = $_GET['action'] ?? 'session';
    $method = $_SERVER['REQUEST_METHOD'];
    if (!in_array($method, ['GET', 'POST'], true)) respond(['error' => '許可されていないメソッドです。'], 405);
    $user = owner();
    if ($action === 'session' && $method === 'GET') {
        $exists = (bool) db()->query('SELECT id FROM calendar_users WHERE id = 1')->fetch();
        respond(['authenticated' => $user !== null, 'username' => $user['username'] ?? null, 'accountRequired' => !$exists, 'companionPrototype' => companion_enabled(), 'rememberAvailable' => (!empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off' && (companion_enabled() || owner_remember_available())), 'role' => $user && (int) $user['id'] === 2 ? 'companion' : 'owner', 'csrf' => $_SESSION['csrf']]);
    }
    if ($method === 'POST') { check_csrf(); $input = body(); }
    if ($action === 'login' && $method === 'POST') {
        rate_limit('login');
        $username = $input['username'] ?? '';
        $password = $input['password'] ?? '';
        if (!is_string($username) || !is_string($password) || strlen($username) > 64 || strlen($password) > 72) respond(['error' => 'ユーザー名またはパスワードが違います。'], 401);
        $query = db()->prepare(companion_enabled() ? 'SELECT * FROM calendar_users WHERE username = ? AND (id = 1 OR (id = 2 AND companion_enabled = 1))' : 'SELECT * FROM calendar_users WHERE username = ? AND id = 1');
        $query->execute([$username]);
        $record = $query->fetch();
        // SQL collation may ignore trailing spaces or case; require the exact stored name.
        if (!$record || !hash_equals($record['username'], $username)) {
            $record = false;
            // Autofill can append spaces. Only remove ASCII/ideographic spaces at the edges,
            // and only if the original username did not exactly match an account.
            $trimmed = preg_replace('/\A[ \x{3000}]+|[ \x{3000}]+\z/u', '', $username);
            if ($trimmed !== null && $trimmed !== '' && $trimmed !== $username) {
                $query->execute([$trimmed]);
                $candidate = $query->fetch();
                if ($candidate && hash_equals($candidate['username'], $trimmed)) {
                    $record = $candidate;
                    $username = $trimmed;
                }
            }
        }
        $dummy = '$2y$10$92IXUNpkjO0rOQ5byMi.Ye4oKoEa3Ro9llC/.og/at2uheWG/igi.';
        $valid = password_verify($password, $record['password_hash'] ?? $dummy);
        if (!$record || !$valid || !hash_equals($record['username'], $username)) respond(['error' => 'ユーザー名またはパスワードが違います。'], 401);
        if (password_needs_rehash($record['password_hash'], PASSWORD_DEFAULT)) {
            $query = db()->prepare('UPDATE calendar_users SET password_hash = ? WHERE id = ? AND password_hash = ?');
            $query->execute([password_hash($password, PASSWORD_DEFAULT), $record['id'], $record['password_hash']]);
        }
        $remember = ($input['remember'] ?? false) === true;
        if ($remember && (int) $record['id'] === 1 && !owner_remember_available()) respond(['error' => 'ログイン維持用テーブルの準備が必要です。'], 400);
        if ($remember && (empty($_SERVER['HTTPS']) || $_SERVER['HTTPS'] === 'off')) respond(['error' => 'ログイン維持にはHTTPSが必要です。'], 400);
        if (companion_enabled() || isset($_COOKIE['calendar_remember'])) forget_browser();
        forget_owner_browser();
        authenticate($record);
        if ($remember && (int) $record['id'] === 1) issue_owner_remember($record);
        if ($remember && (int) $record['id'] === 2) issue_remember($record);
        respond(['authenticated' => true, 'username' => $record['username'], 'companionPrototype' => companion_enabled(), 'role' => (int) $record['id'] === 2 ? 'companion' : 'owner', 'csrf' => $_SESSION['csrf']]);
    }
    if (!$user) respond(['error' => 'ログインが必要です。'], 401);
    $userId = (int) $user['id'];
    if (companion_enabled()) require $privateRoot . '/app/companion.php';
    require $privateRoot . '/app/todos.php';
    if ($action === 'logout' && $method === 'POST') {
        if (companion_enabled() || isset($_COOKIE['calendar_remember'])) forget_browser();
        forget_owner_browser();
        $_SESSION = [];
        session_regenerate_id(true);
        $_SESSION['csrf'] = bin2hex(random_bytes(32));
        respond(['authenticated' => false, 'csrf' => $_SESSION['csrf']]);
    }
    if ($action === 'password' && $method === 'POST') {
        rate_limit('password');
        $current = $input['current'] ?? '';
        $password = $input['password'] ?? '';
        if (!is_string($current) || strlen($current) > 72 || !password_verify($current, $user['password_hash'])) respond(['error' => '現在のパスワードが違います。'], 422);
        if (!is_string($password) || strlen($password) < 12 || strlen($password) > 72) respond(['error' => '新しいパスワードは12〜72バイトにしてください。'], 422);
        $query = db()->prepare('UPDATE calendar_users SET password_hash = ?, session_version = session_version + 1 WHERE id = ? AND password_hash = ?');
        $query->execute([password_hash($password, PASSWORD_DEFAULT), $userId, $user['password_hash']]);
        if ($query->rowCount() !== 1) respond(['error' => '別の端末で変更されました。ログインし直してください。'], 409);
        if ($userId === 1) {
            forget_owner_browser();
            if (owner_remember_available()) db()->prepare('DELETE FROM calendar_remember_tokens WHERE user_id = 1 AND session_version <= ?')->execute([$user['session_version']]);
        }
        $user['session_version'] = (int) $user['session_version'] + 1;
        authenticate($user);
        respond(['csrf' => $_SESSION['csrf']]);
    }
    if ($action === 'offline-snapshot' && $method === 'GET') {
        if ($userId !== 1) respond(['error' => '本人のみ保存できます。'], 403);
        $day = new DateTimeImmutable('today', new DateTimeZone('Asia/Tokyo'));
        $start = $day->format('Y-m-d');
        $end = $day->modify('+30 days')->format('Y-m-d');
        $pdo = db();
        $pdo->beginTransaction();
        $lock = $pdo->prepare('SELECT id FROM calendar_users WHERE id = ? FOR UPDATE');
        $lock->execute([$userId]);
        $query = $pdo->prepare('SELECT title, start_date AS date, end_date AS endDate, start_time AS time, end_time AS endTime FROM calendar_events WHERE user_id = ? AND start_date <= ? AND end_date >= ? ORDER BY start_date, start_time, id');
        $query->execute([$userId, $end, $start]);
        $events = $query->fetchAll();
        $query = $pdo->prepare('SELECT title, done, todo_date AS date FROM calendar_todos WHERE user_id = ? AND todo_date BETWEEN ? AND ? ORDER BY todo_date, created_at, id');
        $query->execute([$userId, $start, $end]);
        $todos = $query->fetchAll();
        $pdo->commit();
        $items = ['start' => $start, 'end' => $end, 'events' => $events, 'todos' => $todos];
        $version = hash('sha256', json_encode($items, JSON_THROW_ON_ERROR));
        $status = ['username' => $user['username'], 'savedAt' => time() * 1000, 'version' => $version];
        if (hash_equals($version, $_SERVER['HTTP_X_CALENDAR_SNAPSHOT'] ?? '')) respond($status + ['unchanged' => true]);
        respond($status + $items);
    }
    if ($action === 'events' && $method === 'GET') {
        $pdo = db();
        $pdo->beginTransaction();
        $query = $pdo->prepare('SELECT revision FROM calendar_users WHERE id = ? FOR UPDATE');
        $query->execute([$userId]);
        $revision = (string) $query->fetchColumn();
        if (isset($_GET['revision']) && $_GET['revision'] === $revision) { $pdo->commit(); respond(['unchanged' => true, 'revision' => $revision]); }
        $query = $pdo->prepare('SELECT * FROM calendar_events WHERE user_id = ? ORDER BY start_date, start_time, id');
        $query->execute([$userId]);
        $items = array_map('event_row', $query->fetchAll());
        $pdo->commit();
        respond(['events' => $items, 'revision' => $revision]);
    }
    if (!in_array($action, ['save', 'delete', 'import'], true) || $method !== 'POST') respond(['error' => '操作が見つかりません。'], 404);
    $pdo = db();
    $pdo->beginTransaction();
    $lock = $pdo->prepare('SELECT revision FROM calendar_users WHERE id = ? FOR UPDATE');
    $lock->execute([$userId]);
    $result = [];
    if ($action === 'save') {
        $item = calendar_event($input['event'] ?? null);
        $expected = $input['version'] ?? 0;
        if (!is_int($expected) || $expected < 0) throw new InvalidArgumentException('版番号が不正です。');
        $query = $pdo->prepare('SELECT * FROM calendar_events WHERE user_id = ? AND id = ?');
        $query->execute([$userId, $item['id']]);
        $existing = $query->fetch();
        if (($existing && (int) $existing['version'] !== $expected) || (!$existing && $expected !== 0)) { $pdo->rollBack(); respond(['error' => 'この予定は別の端末で変更または削除されました。メモを控え、予定を再読込してから編集してください。'], 409); }
        if ($existing) {
            $query = $pdo->prepare('UPDATE calendar_events SET title = ?, start_date = ?, end_date = ?, start_time = ?, end_time = ?, color = ?, note = ?, links_json = ?, version = version + 1 WHERE user_id = ? AND id = ?');
            $query->execute([$item['title'], $item['date'], $item['endDate'], $item['time'], $item['endTime'], $item['color'], $item['note'], json_encode($item['links'], JSON_UNESCAPED_UNICODE | JSON_THROW_ON_ERROR), $userId, $item['id']]);
        } else insert_event($item, $userId);
        $item['version'] = $expected + 1;
        $result['event'] = $item;
    } elseif ($action === 'delete') {
        if (!is_string($input['id'] ?? null) || !is_int($input['version'] ?? null) || $input['version'] < 1) throw new InvalidArgumentException('予定IDまたは版番号が不正です。');
        $query = $pdo->prepare('DELETE FROM calendar_events WHERE user_id = ? AND id = ? AND version = ?');
        $query->execute([$userId, $input['id'], $input['version']]);
        if ($query->rowCount() !== 1) { $pdo->rollBack(); respond(['error' => '別の端末で変更されました。再読込して確認してください。'], 409); }
    } else {
        if (!is_array($input['events'] ?? null) || !array_is_list($input['events']) || count($input['events']) > 500) throw new InvalidArgumentException('一度に移行できる予定は500件までです。');
        $items = array_map('calendar_event', $input['events']);
        $added = 0;
        $skipped = 0;
        foreach ($items as $item) {
            $query = $pdo->prepare('SELECT id FROM calendar_events WHERE user_id = ? AND id = ?');
            $query->execute([$userId, $item['id']]);
            if ($query->fetch()) { $skipped++; continue; }
            insert_event($item, $userId);
            $added++;
        }
        $result = ['added' => $added, 'skipped' => $skipped];
    }
    $query = $pdo->prepare('UPDATE calendar_users SET revision = revision + 1 WHERE id = ?');
    $query->execute([$userId]);
    $pdo->commit();
    respond($result);
} catch (InvalidArgumentException $error) {
    if (isset($pdo) && $pdo->inTransaction()) $pdo->rollBack();
    respond(['error' => $error->getMessage()], 422);
} catch (Throwable $error) {
    if (isset($pdo) && $pdo->inTransaction()) $pdo->rollBack();
    error_log('Calendar API: ' . get_class($error) . ' code=' . $error->getCode());
    respond(['error' => 'サーバー処理に失敗しました。接続設定・テーブル作成・サーバーログをご確認ください。'], 503);
}
