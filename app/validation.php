<?php
declare(strict_types=1);

function calendar_date(mixed $value): bool
{
    if (!is_string($value) || !preg_match('/^\d{4}-\d{2}-\d{2}$/D', $value)) return false;
    $date = DateTimeImmutable::createFromFormat('!Y-m-d', $value);
    return $date !== false && $date->format('Y-m-d') === $value && $value >= '1900-01-01' && $value <= '2100-12-31';
}

function calendar_event(mixed $input): array
{
    if (!is_array($input)) throw new InvalidArgumentException('予定データが不正です。');
    $item = [];
    foreach (['id', 'title', 'date', 'time', 'note'] as $field) {
        if (!isset($input[$field]) || !is_string($input[$field])) throw new InvalidArgumentException('予定の項目が不正です。');
        $item[$field] = $input[$field];
    }
    $item['endDate'] = $input['endDate'] ?? $item['date'];
    $item['endTime'] = $input['endTime'] ?? '';
    $item['color'] = $input['color'] ?? '#00bdd2';
    $item['links'] = $input['links'] ?? [];
    if (!preg_match('/^[a-zA-Z0-9_-]{1,64}$/D', $item['id']) || mb_strlen($item['title']) > 160 || strlen($item['note']) > 200000) throw new InvalidArgumentException('予定名またはメモが長すぎるか、IDが不正です。');
    if (!calendar_date($item['date']) || !calendar_date($item['endDate']) || $item['endDate'] < $item['date']) throw new InvalidArgumentException('開始日・終了日をご確認ください。');
    foreach (['time', 'endTime'] as $field) {
        if (!is_string($item[$field]) || !preg_match('/^(?:[0-2][0-9]:[0-5][0-9])?$/D', $item[$field]) || ($item[$field] !== '' && substr($item[$field], 0, 2) > '23')) throw new InvalidArgumentException('時刻が不正です。');
    }
    if (($item['time'] === '' && $item['endTime'] !== '') || ($item['time'] !== '' && $item['endTime'] !== '' && $item['date'] === $item['endDate'] && $item['endTime'] < $item['time'])) throw new InvalidArgumentException('終了時刻は開始時刻以降にしてください。');
    if (!is_string($item['color']) || !preg_match('/^#[0-9a-f]{6}$/iD', $item['color'])) throw new InvalidArgumentException('色が不正です。');
    if (!is_array($item['links']) || !array_is_list($item['links']) || count($item['links']) > 30) throw new InvalidArgumentException('URLは30件までです。');
    foreach ($item['links'] as &$link) {
        if (!is_array($link) || !isset($link['label'], $link['url']) || !is_string($link['label']) || !is_string($link['url']) || mb_strlen($link['label']) > 160 || strlen($link['url']) > 4096) throw new InvalidArgumentException('URLの項目が不正です。');
        $parts = parse_url($link['url']);
        if (!$parts || !isset($parts['host']) || !in_array(strtolower($parts['scheme'] ?? ''), ['http', 'https'], true) || preg_match('/[\x00-\x20\x7f]/', $link['url'])) throw new InvalidArgumentException('http/httpsのURLを入力してください。');
        $link = ['label' => $link['label'], 'url' => $link['url']];
    }
    unset($link);
    return $item;
}
