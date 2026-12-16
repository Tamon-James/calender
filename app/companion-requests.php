<?php
declare(strict_types=1);

function companion_id(mixed $value): string
{
    if (!is_string($value) || !preg_match('/^[a-zA-Z0-9_-]{1,64}$/D', $value)) throw new InvalidArgumentException('IDが不正です。');
    return $value;
}

function companion_todo(array $item): array
{
    $title = $item['title'] ?? null;
    if (!is_string($title) || trim($title) === '' || mb_strlen($title) > 200 || !calendar_date($item['date'] ?? null) || ($item['done'] ?? null) !== false) {
        throw new InvalidArgumentException('Todoのタイトル・日付を確認してください。追加時は未完了です。');
    }
    return ['id' => companion_id($item['id'] ?? null), 'title' => trim($title), 'date' => $item['date']];
}

function companion_batch(array $input, string $requestId): array
{
    if (array_diff(array_keys($input), ['events', 'todos', 'requestId', 'preview'])) throw new InvalidArgumentException('予定とTodoの新規追加だけに対応しています。');
    $items = [];
    foreach (['events', 'todos'] as $kind) {
        $list = array_key_exists($kind, $input) ? $input[$kind] : [];
        if (!is_array($list) || !array_is_list($list) || count($list) + count($items) > 50) throw new InvalidArgumentException('events・todosは合計50件までの配列にしてください。');
        $allowed = $kind === 'events' ? ['title', 'date', 'endDate', 'time', 'endTime', 'color', 'note', 'links'] : ['date', 'title'];
        foreach ($list as $i => $entry) {
            try {
                if (!is_array($entry) || array_diff(array_keys($entry), $allowed) || in_array(null, $entry, true)) throw new InvalidArgumentException('指定できない項目があります。');
                if (!is_string($entry['title'] ?? null) || trim($entry['title']) === '') throw new InvalidArgumentException('タイトルが必要です。');
                $entry['title'] = trim($entry['title']);
                $entry['id'] = hash('sha256', "$requestId:$kind:$i");
                $item = $kind === 'events' ? calendar_event($entry + ['time' => '', 'note' => '']) : companion_todo($entry + ['done' => false]);
                $items[] = ['kind' => $kind, 'item' => $item];
            } catch (InvalidArgumentException $e) {
                throw new InvalidArgumentException(($kind === 'events' ? '予定' : 'Todo') . ($i + 1) . '件目：' . $e->getMessage());
            }
        }
    }
    if (!$items) throw new InvalidArgumentException('予定またはTodoを1件以上入力してください。');
    return $items;
}

function companion_preview(array $entries): array
{
    $matchEvent = db()->prepare('SELECT 1 FROM calendar_events WHERE user_id = 1 AND shared = 1 AND start_date = ? AND start_time = ? AND BINARY TRIM(title) = ? LIMIT 1');
    $matchTodo = db()->prepare('SELECT 1 FROM calendar_todos WHERE user_id = 1 AND shared = 1 AND todo_date = ? AND BINARY TRIM(title) = ? LIMIT 1');
    $seen = [];
    foreach ($entries as &$entry) {
        $item = $entry['item'];
        $event = $entry['kind'] === 'events';
        $fields = $event ? [$item['date'], $item['time'], $item['title']] : [$item['date'], $item['title']];
        $match = $event ? $matchEvent : $matchTodo;
        $match->execute($fields);
        $key = json_encode($fields, JSON_THROW_ON_ERROR);
        $entry['skip'] = $match->fetchColumn() ? '共有済み' : (isset($seen[$key]) ? '入力内で重複' : '');
        $seen[$key] = true;
    }
    return $entries;
}

function companion_insert(string $kind, array $item): void
{
    $table = $kind === 'events' ? 'calendar_events' : 'calendar_todos';
    $query = db()->prepare("SELECT id FROM $table WHERE user_id = 1 AND id = ?");
    $query->execute([$item['id']]);
    if ($query->fetch()) {
        db()->rollBack();
        respond(['error' => 'このIDでは追加できません。保存結果を確認してください。'], 403);
    }
    if ($kind === 'events') {
        insert_event($item, 1);
        db()->prepare('UPDATE calendar_events SET shared = 1, created_by = 2 WHERE user_id = 1 AND id = ?')->execute([$item['id']]);
    } else {
        db()->prepare('INSERT INTO calendar_todos (user_id, id, todo_date, title, done, shared, created_by) VALUES (1, ?, ?, ?, 0, 1, 2)')->execute([$item['id'], $item['date'], $item['title']]);
    }
}

const COMPANION_CANCELLED_MARKER = 'cancelled';

function companion_cancelled(string $id): array
{
    return ['saved' => false, 'cancelled' => true, 'requestId' => $id];
}

function companion_receipt(string $id, ?string $hash = null): ?array
{
    $query = db()->prepare('SELECT payload_hash, events_added, todos_added, skipped FROM calendar_companion_requests WHERE user_id = 2 AND request_id = ?');
    $query->execute([$id]);
    $row = $query->fetch();
    if (!$row) return null;
    if (rtrim($row['payload_hash']) === COMPANION_CANCELLED_MARKER) {
        if ($hash === null) return companion_cancelled($id);
        db()->rollBack();
        respond(companion_cancelled($id) + ['code' => 'companion_cancelled', 'error' => 'この依頼は取消済みです。新しく追加する場合は再度操作してください。'], 409);
    }
    if ($hash !== null && !hash_equals($row['payload_hash'], $hash)) {
        db()->rollBack();
        respond(['error' => 'この依頼IDは別の内容で登録済みです。'], 409);
    }
    return ['saved' => true, 'requestId' => $id, 'events' => (int) $row['events_added'], 'todos' => (int) $row['todos_added'], 'skipped' => (int) $row['skipped']];
}

if ($method === 'GET' && $action === 'companion-result') {
    $id = companion_id($_GET['requestId'] ?? null);
    respond(companion_receipt($id) ?? ['saved' => false, 'requestId' => $id]);
}
if ($method !== 'POST' || !in_array($action, ['save', 'todo-save', 'companion-preview', 'companion-add', 'companion-cancel'], true)) respond(['error' => '許可されていない操作です。'], 403);
$cancel = $action === 'companion-cancel';
$single = $action === 'save' || $action === 'todo-save';
if ($cancel) {
    if (array_diff(array_keys($input), ['requestId'])) throw new InvalidArgumentException('取消には依頼IDだけを指定してください。');
    $requestId = companion_id($input['requestId'] ?? null);
} elseif ($single) {
    if (($input['version'] ?? null) !== 0) respond(['error' => '専用アカウントは新規追加のみ可能です。'], 403);
    $entry = $action === 'save' ? calendar_event($input['event'] ?? null) : companion_todo($input);
    $entries = [['kind' => $action === 'save' ? 'events' : 'todos', 'item' => $entry]];
    $requestId = $entry['id'];
} else {
    $requestId = companion_id($input['requestId'] ?? null);
    $entries = companion_batch($input, $requestId);
}
$hash = $cancel ? null : hash('sha256', json_encode($entries, JSON_THROW_ON_ERROR));
$pdo = db();
$pdo->beginTransaction();
$record = $pdo->query('SELECT companion_enabled, session_version FROM calendar_users WHERE id = 2 FOR UPDATE')->fetch();
if (!$record || !$record['companion_enabled'] || (int) $record['session_version'] !== $_SESSION['session_version']) {
    $pdo->rollBack();
    respond(['error' => '専用アクセスは失効しました。再ログインしてください。'], 401);
}
$pdo->query('SELECT id FROM calendar_users WHERE id = 1 FOR UPDATE');
$receipt = companion_receipt($requestId, $hash);
if ($cancel) {
    if (!$receipt) {
        $pdo->prepare('INSERT INTO calendar_companion_requests (user_id, request_id, payload_hash, events_added, todos_added, skipped) VALUES (2, ?, ?, 0, 0, 0)')->execute([$requestId, COMPANION_CANCELLED_MARKER]);
        $receipt = companion_cancelled($requestId);
    }
    $pdo->commit();
    respond($receipt);
}
if ($receipt) {
    $pdo->commit();
    respond($receipt + ['replayed' => true]);
}
if (!$single) {
    $entries = companion_preview($entries);
    $preview = hash('sha256', json_encode($entries, JSON_THROW_ON_ERROR));
    if ($action === 'companion-preview') {
        $pdo->commit();
        respond(['requestId' => $requestId, 'preview' => $preview, 'entries' => $entries]);
    }
    if (!is_string($input['preview'] ?? null) || !hash_equals($preview, $input['preview'])) {
        $pdo->rollBack();
        respond(['error' => '入力または重複候補が変わりました。もう一度プレビューしてください。'], 409);
    }
}
$result = ['saved' => true, 'requestId' => $requestId, 'events' => 0, 'todos' => 0, 'skipped' => 0];
foreach ($entries as $entry) {
    if (!empty($entry['skip'])) { $result['skipped']++; continue; }
    companion_insert($entry['kind'], $entry['item']);
    $result[$entry['kind']]++;
}
if ($result['events'] + $result['todos'] > 0) $pdo->exec('UPDATE calendar_users SET revision = revision + 1 WHERE id = 1');
$pdo->prepare('INSERT INTO calendar_companion_requests (user_id, request_id, payload_hash, events_added, todos_added, skipped) VALUES (2, ?, ?, ?, ?, ?)')->execute([$requestId, $hash, $result['events'], $result['todos'], $result['skipped']]);
$pdo->commit();
if ($action === 'save') $result['event'] = $entries[0]['item'] + ['version' => 1, 'creatorId' => 2];
if ($action === 'todo-save') $result['ok'] = true;
respond($result);
