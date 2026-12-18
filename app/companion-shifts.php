<?php
declare(strict_types=1);

const COMPANION_SHIFT_COLOR = '#9333ea';
const COMPANION_SHIFT_LABELS = ['early' => '早', 'late' => '遅'];

function companion_shift_type(array $row): ?string
{
    $title = preg_replace('/^[\s　]+|[\s　]+$/u', '', $row['title']);
    if ($title === '') {
        return $row['color'] === COMPANION_SHIFT_COLOR && $row['legacy_shift'] ? 'unknown' : null;
    }
    if (in_array($row['color'], [COMPANION_SHIFT_COLOR, '#4520dc', '#dbb6ef'], true)) {
        if ($title === '早') return 'early';
        if ($title === '遅') return 'late';
    }
    if (!preg_match('/\Aバイト(?:[\s　]*([早遅])(?:番|い)?|[\s　]*[（(][\s　]*([早遅])(?:番|い)?[\s　]*[）)])?\z/u', $title, $match)) {
        return null;
    }
    return match (($match[1] ?? '') ?: ($match[2] ?? '')) {
        '早' => 'early',
        '遅' => 'late',
        default => 'unknown',
    };
}

function companion_shift_month(mixed $month): array
{
    if (!is_string($month) || !preg_match('/\A[1-9][0-9]{3}-(?:0[1-9]|1[0-2])\z/', $month)) {
        throw new InvalidArgumentException('年月を YYYY-MM で指定してください。');
    }
    $first = $month . '-01';
    if (!calendar_date($first)) throw new InvalidArgumentException('年月が対応範囲外です。');
    $last = (new DateTimeImmutable($first))->format('Y-m-t');
    return [$first, $last];
}

function companion_shift_rows(PDO $pdo, string $first, string $last): array
{
    $query = $pdo->prepare(
        'SELECT id, title, start_date, end_date, start_time, end_time, color, version,
            BINARY SUBSTRING_INDEX(REPLACE(note, CONCAT(CHAR(13), CHAR(10)), CHAR(10)), CHAR(10), 1) = ? AS legacy_shift
         FROM calendar_events WHERE user_id = 1 AND start_date <= ? AND end_date >= ?
         AND BINARY color IN (?, ?, ?) ORDER BY start_date, start_time, id'
    );
    $query->execute(['元のカレンダー：バイト', $last, $first, COMPANION_SHIFT_COLOR, '#4520dc', '#dbb6ef']);
    $result = [];
    foreach ($query->fetchAll() as $row) {
        $type = companion_shift_type($row);
        if ($type === null) continue;
        $row['shift'] = $type;
        $result[] = $row;
    }
    return $result;
}

function companion_shift_days(array $rows, string $first, string $last): array
{
    $result = [];
    foreach ($rows as $row) {
        $date = max($first, $row['start_date']);
        $until = min($last, $row['end_date']);
        $range = $row['start_date'] !== $row['end_date'];
        while ($date <= $until) {
            $result[$date][] = [
                'shift' => $row['shift'],
                'time' => $range ? '' : $row['start_time'],
                'endTime' => $range ? '' : $row['end_time'],
                'multiDay' => $range,
                'needsTitleUpdate' => $row['title'] !== (COMPANION_SHIFT_LABELS[$row['shift']] ?? ''),
            ];
            if ($date === $until) break;
            $date = (new DateTimeImmutable($date))->modify('+1 day')->format('Y-m-d');
        }
    }
    ksort($result);
    return $result;
}

if (!$isCompanion && $action === 'companion-shifts-permission' && $method === 'POST') {
    if (array_keys($input) !== ['enabled'] || !is_bool($input['enabled'])) {
        throw new InvalidArgumentException('バイト予定の権限設定が不正です。');
    }
    $pdo = db();
    $pdo->beginTransaction();
    $companion = $pdo->query('SELECT companion_enabled FROM calendar_users WHERE id = 2 FOR UPDATE')->fetch();
    $ownerRow = $pdo->query('SELECT * FROM calendar_users WHERE id = 1 FOR UPDATE')->fetch();
    if (!array_key_exists('companion_shifts_enabled', $ownerRow)) {
        $pdo->rollBack();
        respond(['error' => 'バイト予定権限の導入が未完了です。'], 409);
    }
    if ($input['enabled'] && !$companion) {
        $pdo->rollBack();
        respond(['error' => '専用アカウントを作成してください。'], 409);
    }
    $pdo->prepare('UPDATE calendar_users SET companion_shifts_enabled = ? WHERE id = 1')->execute([(int) $input['enabled']]);
    $pdo->commit();
    respond(['enabled' => $input['enabled']]);
}

if (!in_array($action, ['companion-shifts', 'companion-shifts-save'], true)) return;
if (!$isCompanion) respond(['error' => '専用アカウントでのみ利用できます。'], 403);
if (($action === 'companion-shifts' && $method !== 'GET') || ($action === 'companion-shifts-save' && $method !== 'POST')) {
    respond(['error' => '許可されていないメソッドです。'], 405);
}
$write = $action === 'companion-shifts-save';
$month = $write ? ($input['month'] ?? null) : ($_GET['month'] ?? null);
[$first, $last] = companion_shift_month($month);
$pdo = db();
$pdo->beginTransaction();
$companion = $pdo->query('SELECT companion_enabled, session_version FROM calendar_users WHERE id = 2 FOR UPDATE')->fetch();
if (!$companion || !$companion['companion_enabled'] || (int) $companion['session_version'] !== $_SESSION['session_version']) {
    $pdo->rollBack();
    respond(['error' => '専用アクセスは失効しました。再ログインしてください。'], 401);
}
$ownerRow = $pdo->query('SELECT * FROM calendar_users WHERE id = 1 FOR UPDATE')->fetch();
if (empty($ownerRow['companion_shifts_enabled'])) {
    $pdo->rollBack();
    respond(['error' => '本人の設定でバイト予定の照合・登録が許可されていません。'], 403);
}
$rows = companion_shift_rows($pdo, $first, $last);
$days = companion_shift_days($rows, $first, $last);
$version = hash('sha256', json_encode([$month, array_map(fn($row) => [$row['id'], $row['version']], $rows)], JSON_THROW_ON_ERROR));
if (!$write) {
    $pdo->commit();
    respond(['month' => $month, 'days' => array_map(fn($date, $entries) => ['date' => $date, 'entries' => $entries], array_keys($days), array_values($days)), 'version' => $version]);
}
if (array_diff(array_keys($input), ['month', 'version', 'shifts']) || !is_string($input['version'] ?? null)
    || !is_array($input['shifts'] ?? null) || !array_is_list($input['shifts']) || count($input['shifts']) < 1 || count($input['shifts']) > 31) {
    throw new InvalidArgumentException('照合した月と早番・遅番を1〜31日分指定してください。');
}
if (!hash_equals($version, $input['version'])) {
    $pdo->rollBack();
    respond(['error' => '予定が変更されたため保存していません。もう一度読み込んでください。'], 409);
}
$requested = [];
foreach ($input['shifts'] as $item) {
    if (!is_array($item) || array_diff(array_keys($item), ['date', 'shift', 'time', 'endTime'])
        || !calendar_date($item['date'] ?? null) || $item['date'] < $first || $item['date'] > $last
        || !in_array($item['shift'] ?? null, ['early', 'late'], true) || isset($requested[$item['date']])
        || !is_string($item['time'] ?? null) || !is_string($item['endTime'] ?? null)
        || !preg_match('/\A(?:[01][0-9]|2[0-3]):[0-5][0-9]\z/', $item['time'])
        || !preg_match('/\A(?:[01][0-9]|2[0-3]):[0-5][0-9]\z/', $item['endTime'])
        || $item['endTime'] <= $item['time']) {
        throw new InvalidArgumentException('照合した月の日付・早遅・開始終了時刻を重複なく指定してください。日をまたぐ登録はできません。');
    }
    $requested[$item['date']] = $item;
}
$singleRows = [];
foreach ($rows as $row) {
    if ($row['start_date'] === $row['end_date']) $singleRows[$row['start_date']] = $row;
}
$changes = [];
$changedCount = 0;
foreach ($requested as $date => $entry) {
    $shift = $entry['shift'];
    $label = COMPANION_SHIFT_LABELS[$shift];
    $start = $entry['time'];
    $end = $entry['endTime'];
    $matches = $days[$date] ?? [];
    if (count($matches) > 1 || ($matches[0]['multiDay'] ?? false)) {
        $status = 'ambiguous';
    } elseif (!$matches) {
        $pdo->prepare("INSERT INTO calendar_events (user_id, id, title, start_date, end_date, start_time, end_time, color, note, links_json, shared, created_by)
            VALUES (1, ?, ?, ?, ?, ?, ?, ?, '', '[]', 0, 2)")
            ->execute([bin2hex(random_bytes(24)), $label, $date, $date, $start, $end, COMPANION_SHIFT_COLOR]);
        $status = 'added';
        $changedCount++;
    } elseif (!$matches[0]['needsTitleUpdate'] && $matches[0]['shift'] === $shift && $matches[0]['time'] === $start && $matches[0]['endTime'] === $end) {
        $status = 'unchanged';
    } else {
        $query = $pdo->prepare('UPDATE calendar_events SET title = ?, start_time = ?, end_time = ?, version = version + 1 WHERE user_id = 1 AND id = ? AND version = ?');
        $query->execute([$label, $start, $end, $singleRows[$date]['id'], $singleRows[$date]['version']]);
        if ($query->rowCount() !== 1) {
            $pdo->rollBack();
            respond(['error' => '予定が変更されたため保存していません。もう一度読み込んでください。'], 409);
        }
        $status = 'updated';
        $changedCount++;
    }
    $changes[] = ['date' => $date, 'status' => $status];
}
if ($changedCount > 0) $pdo->exec('UPDATE calendar_users SET revision = revision + 1 WHERE id = 1');
$pdo->commit();
respond(['changes' => $changes]);
