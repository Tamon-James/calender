<?php
declare(strict_types=1);
if ($action === 'todos' && $method === 'GET') {
    $date = $_GET['date'] ?? '';
    if (!is_string($date) || !calendar_date($date)) throw new InvalidArgumentException('日付が不正です。');
    $query = db()->prepare('SELECT id, todo_date AS date, title, done, version FROM calendar_todos WHERE user_id = ? AND todo_date = ? ORDER BY created_at, id');
    $query->execute([$userId, $date]);
    $items = $query->fetchAll();
    foreach ($items as &$item) { $item['done'] = (bool) $item['done']; $item['version'] = (int) $item['version']; }
    unset($item);
    respond(['todos' => $items]);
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
