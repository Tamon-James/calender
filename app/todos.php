<?php
declare(strict_types=1);
function todo_today(): string
{
    return (new DateTimeImmutable('today', new DateTimeZone('Asia/Tokyo')))->format('Y-m-d');
}

if ($method === 'POST' && in_array($action, ['todo-carry', 'todo-roll'], true)) {
    if ($userId !== 1) respond(['error' => '本人のみ設定できます。'], 403);
    if (!array_key_exists('todo_carry_from', $user)) respond(['error' => 'Todoの持ち越し設定にはDBの更新が必要です。'], 503);
    if ($action === 'todo-carry' && !is_bool($input['enabled'] ?? null)) throw new InvalidArgumentException('持ち越しの設定が不正です。');
    $pdo = db();
    $pdo->beginTransaction();
    $lock = $pdo->prepare('SELECT todo_carry_from FROM calendar_users WHERE id = ? FOR UPDATE');
    $lock->execute([$userId]);
    $from = $lock->fetchColumn();
    $today = todo_today();
    $next = $from;
    $moved = 0;
    if ($action === 'todo-carry') {
        $next = $input['enabled'] ? ($from ?? $today) : null;
    } elseif ($from !== null && $from < $today) {
        $query = $pdo->prepare('UPDATE calendar_todos SET todo_date = ?, version = version + 1 WHERE user_id = ? AND done = 0 AND todo_date >= ? AND todo_date < ?');
        $query->execute([$today, $userId, $from, $today]);
        $moved = $query->rowCount();
        $next = $today;
    }
    if ($from !== $next) {
        $pdo->prepare('UPDATE calendar_users SET todo_carry_from = ? WHERE id = ?')->execute([$next, $userId]);
    }
    $pdo->commit();
    respond(['carryEnabled' => $next !== null, 'moved' => $moved]);
}
if ($action === 'todos' && $method === 'GET') {
    $date = $_GET['date'] ?? '';
    if (!is_string($date) || !calendar_date($date)) throw new InvalidArgumentException('日付が不正です。');
    $creator = companion_enabled() ? ', COALESCE(created_by, user_id) AS creatorId' : '';
    $query = db()->prepare("SELECT id, todo_date AS date, title, done, version$creator FROM calendar_todos WHERE user_id = ? AND todo_date = ? ORDER BY created_at, id");
    $query->execute([$userId, $date]);
    $items = $query->fetchAll();
    foreach ($items as &$item) {
        $item['done'] = (bool) $item['done'];
        $item['version'] = (int) $item['version'];
        if (isset($item['creatorId'])) $item['creatorId'] = (int) $item['creatorId'];
    }
    unset($item);
    $result = ['todos' => $items];
    if ($userId === 1 && array_key_exists('todo_carry_from', $user)) {
        $from = $user['todo_carry_from'];
        $result['carryEnabled'] = $from !== null;
        $result['carryPending'] = $from !== null && $from < todo_today();
    }
    respond($result);
}
if (in_array($action, ['todo-save', 'todo-delete'], true) && $method === 'POST') {
    $id = $input['id'] ?? null;
    $version = $input['version'] ?? null;
    if (!is_string($id) || !preg_match('/^[a-zA-Z0-9_-]{1,64}$/D', $id) || !is_int($version) || $version < 0) throw new InvalidArgumentException('TodoのIDまたは版番号が不正です。');
    $pdo = db();
    $pdo->beginTransaction();
    $lock = $pdo->prepare('SELECT id FROM calendar_users WHERE id = ? FOR UPDATE');
    $lock->execute([$userId]);
    $query = $pdo->prepare('SELECT version FROM calendar_todos WHERE user_id = ? AND id = ?');
    $query->execute([$userId, $id]);
    $existing = $query->fetchColumn();
    if (($existing !== false && (int) $existing !== $version) || ($existing === false && ($version !== 0 || $action === 'todo-delete'))) {
        $pdo->rollBack();
        respond(['error' => 'Todoが別の端末で変更されました。再読込して確認してください。'], 409);
    }
    if ($action === 'todo-delete') {
        $query = $pdo->prepare('DELETE FROM calendar_todos WHERE user_id = ? AND id = ?');
        $query->execute([$userId, $id]);
    } else {
        $title = $input['title'] ?? null;
        $date = $input['date'] ?? null;
        $done = $input['done'] ?? null;
        if (!is_string($title) || trim($title) === '' || mb_strlen($title) > 200 || !is_string($date) || !calendar_date($date) || !is_bool($done)) throw new InvalidArgumentException('Todoは1〜200文字で入力し、日付を確認してください。');
        if ($existing === false) {
            $query = $pdo->prepare('INSERT INTO calendar_todos (user_id, id, todo_date, title, done) VALUES (?, ?, ?, ?, ?)');
            $query->execute([$userId, $id, $date, trim($title), (int) $done]);
        } else {
            $query = $pdo->prepare('UPDATE calendar_todos SET todo_date = ?, title = ?, done = ?, version = version + 1 WHERE user_id = ? AND id = ?');
            $query->execute([$date, trim($title), (int) $done, $userId, $id]);
        }
    }
    $pdo->commit();
    respond(['ok' => true]);
}
