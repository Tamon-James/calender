<?php
declare(strict_types=1);

$isCompanion = $userId === 2;
if ($isCompanion && !in_array($action, ['session', 'events', 'todos', 'save', 'todo-save', 'companion-preview', 'companion-add', 'companion-result', 'companion-cancel', 'companion-shifts', 'companion-shifts-save', 'logout'], true)) respond(['error' => '専用アカウントでは許可されていない操作です。'], 403);

require __DIR__ . '/companion-shifts.php';

if (!$isCompanion && $action === 'companion-status' && $method === 'GET') {
    $record = db()->query('SELECT username, companion_enabled FROM calendar_users WHERE id = 2')->fetch();
    respond(['account' => $record ?: null, 'shiftsEnabled' => isset($user['companion_shifts_enabled']) ? (bool) $user['companion_shifts_enabled'] : null]);
}
if (!$isCompanion && $action === 'companion-create' && $method === 'POST') {
    $username = $input['username'] ?? null;
    $password = $input['password'] ?? null;
    if (!is_string($username) || !preg_match('/^[a-zA-Z0-9_-]{1,64}$/D', $username) || !is_string($password) || strlen($password) < 12 || strlen($password) > 72) throw new InvalidArgumentException('ユーザー名は英数字・_・-、パスワードは12〜72バイトで入力してください。');
    $pdo = db();
    $pdo->beginTransaction();
    $pdo->query('SELECT id FROM calendar_users WHERE id = 1 FOR UPDATE');
    $query = $pdo->prepare('SELECT id FROM calendar_users WHERE id = 2 OR username = ?');
    $query->execute([$username]);
    if ($query->fetch()) { $pdo->rollBack(); respond(['error' => '専用アカウントまたはユーザー名は既に存在します。'], 409); }
    $pdo->prepare('INSERT INTO calendar_users (id, username, password_hash, companion_enabled) VALUES (2, ?, ?, 1)')->execute([$username, password_hash($password, PASSWORD_DEFAULT)]);
    $pdo->commit();
    respond(['ok' => true]);
}
if (!$isCompanion && $method === 'POST' && in_array($action, ['companion-revoke', 'companion-enable', 'companion-password'], true)) {
    $pdo = db();
    $pdo->beginTransaction();
    $record = $pdo->query('SELECT companion_enabled FROM calendar_users WHERE id = 2 FOR UPDATE')->fetch();
    if (!$record) { $pdo->rollBack(); respond(['error' => '専用アカウントは未作成です。'], 404); }
    if ($action === 'companion-password') {
        $password = $input['password'] ?? null;
        if (!is_string($password) || strlen($password) < 12 || strlen($password) > 72 || str_contains($password, chr(0))) throw new InvalidArgumentException('新しい専用パスワードは12〜72バイトで入力してください。');
        $pdo->prepare('UPDATE calendar_users SET password_hash = ?, session_version = session_version + 1 WHERE id = 2')->execute([password_hash($password, PASSWORD_DEFAULT)]);
    } else {
        $enabled = $action === 'companion-enable';
        if ((bool) $record['companion_enabled'] === $enabled) { $pdo->rollBack(); respond(['error' => '状態が変わりました。設定を開き直してください。'], 409); }
        $pdo->prepare('UPDATE calendar_users SET companion_enabled = ?, session_version = session_version + 1 WHERE id = 2')->execute([(int) $enabled]);
    }
    $pdo->exec('DELETE FROM calendar_remember_tokens WHERE user_id = 2');
    $pdo->commit();
    respond(['ok' => true]);
}
if (!$isCompanion && $action === 'sharing' && $method === 'GET') {
    $events = db()->query('SELECT id, title, start_date AS date, shared, COALESCE(created_by, user_id) AS creatorId FROM calendar_events WHERE user_id = 1 ORDER BY start_date, id')->fetchAll();
    $todos = db()->query('SELECT id, title, todo_date AS date, shared, COALESCE(created_by, user_id) AS creatorId FROM calendar_todos WHERE user_id = 1 ORDER BY todo_date, id')->fetchAll();
    respond(['events' => $events, 'todos' => $todos]);
}
if (!$isCompanion && $action === 'share' && $method === 'POST') {
    $kind = $input['kind'] ?? '';
    if (!in_array($kind, ['event', 'todo'], true) || !is_string($input['id'] ?? null) || !is_bool($input['shared'] ?? null)) throw new InvalidArgumentException('共有指定が不正です。');
    $table = $kind === 'event' ? 'calendar_events' : 'calendar_todos';
    $pdo = db();
    $pdo->beginTransaction();
    $pdo->query('SELECT id FROM calendar_users WHERE id = 1 FOR UPDATE');
    $query = $pdo->prepare("UPDATE $table SET shared = ? WHERE user_id = 1 AND id = ?");
    $query->execute([(int) $input['shared'], $input['id']]);
    $pdo->exec('UPDATE calendar_users SET revision = revision + 1 WHERE id = 1');
    $pdo->commit();
    respond(['ok' => true]);
}
if ($action === 'export' && $method === 'GET') {
    $query = db()->prepare('SELECT * FROM calendar_events WHERE user_id = ? ORDER BY start_date, id');
    $query->execute([$userId]);
    respond(['events' => array_map('event_row', $query->fetchAll())]);
}
if ($isCompanion && $method === 'GET' && $action === 'events') {
    $rows = db()->query('SELECT * FROM calendar_events WHERE user_id = 1 AND shared = 1 ORDER BY start_date, start_time, id')->fetchAll();
    $items = array_map(fn($row) => event_row($row) + ['creatorId' => (int) ($row['created_by'] ?? $row['user_id'])], $rows);
    respond(['events' => $items, 'revision' => null]);
}
if ($isCompanion && $method === 'GET' && $action === 'todos') {
    $date = $_GET['date'] ?? '';
    if (!is_string($date) || !calendar_date($date)) throw new InvalidArgumentException('日付が不正です。');
    $query = db()->prepare('SELECT id, todo_date AS date, title, done, version, COALESCE(created_by, user_id) AS creatorId FROM calendar_todos WHERE user_id = 1 AND shared = 1 AND todo_date = ? ORDER BY created_at, id');
    $query->execute([$date]);
    $items = $query->fetchAll();
    foreach ($items as &$item) { $item['done'] = (bool) $item['done']; $item['version'] = (int) $item['version']; $item['creatorId'] = (int) $item['creatorId']; }
    unset($item);
    respond(['todos' => $items]);
}
if (in_array($action, ['companion-preview', 'companion-add', 'companion-result', 'companion-cancel'], true) && !$isCompanion) {
    respond(['error' => '専用アカウントでのみ利用できます。'], 403);
}
if ($isCompanion && $action !== 'logout') {
    require __DIR__ . '/companion-requests.php';
}
