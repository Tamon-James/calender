<?php
declare(strict_types=1);

function companion_enabled(): bool
{
    return (config()['companion_prototype'] ?? false) === true;
}

function remember_cookie(string $value, int $expires): void
{
    setcookie('calendar_remember', $value, ['expires' => $expires, 'path' => session_get_cookie_params()['path'], 'secure' => true, 'httponly' => true, 'samesite' => 'Strict']);
}

function forget_browser(): void
{
    $selector = $_SESSION['remember_selector'] ?? explode('.', $_COOKIE['calendar_remember'] ?? '')[0];
    if (preg_match('/^[a-f0-9]{32}$/D', $selector) && owner_remember_available()) {
        db()->prepare('DELETE FROM calendar_remember_tokens WHERE selector = ? AND user_id = 2')->execute([$selector]);
    }
    remember_cookie('', time() - 3600);
    unset($_SESSION['remember_selector'], $_SESSION['remember_expires']);
}

function issue_remember(array $user): void
{
    if (empty($_SERVER['HTTPS']) || $_SERVER['HTTPS'] === 'off') respond(['error' => 'ログイン維持にはHTTPSが必要です。'], 400);
    forget_browser();
    $selector = bin2hex(random_bytes(16));
    $token = bin2hex(random_bytes(32));
    $expires = time() + 2592000;
    db()->prepare('INSERT INTO calendar_remember_tokens (selector, user_id, token_hash, session_version, expires_at, csrf_hash) VALUES (?, ?, ?, ?, ?, ?)')->execute([$selector, $user['id'], hash('sha256', $token), $user['session_version'], $expires, hash('sha256', $_SESSION['csrf'])]);
    $_SESSION['remember_selector'] = $selector;
    $_SESSION['remember_expires'] = $expires;
    remember_cookie($selector . '.' . $token, $expires);
}

function restore_remember(): void
{
    $cookie = $_COOKIE['calendar_remember'] ?? '';
    if ($cookie === '') return;
    if (empty($_SERVER['HTTPS']) || $_SERVER['HTTPS'] === 'off') return;
    if (!preg_match('/^([a-f0-9]{32})\.([a-f0-9]{64})$/D', $cookie, $parts)) { remember_cookie('', time() - 3600); return; }
    $pdo = db();
    $pdo->beginTransaction();
    try {
        $query = $pdo->prepare('SELECT * FROM calendar_users WHERE id = 2 FOR UPDATE');
        $query->execute();
        $user = $query->fetch();
        $query = $pdo->prepare('SELECT * FROM calendar_remember_tokens WHERE selector = ? FOR UPDATE');
        $query->execute([$parts[1]]);
        $row = $query->fetch();
        if (!$user || !$user['companion_enabled'] || !$row || (int) $row['user_id'] !== 2 || (int) $row['session_version'] !== (int) $user['session_version'] || (int) $row['expires_at'] <= time() || !hash_equals($row['token_hash'], hash('sha256', $parts[2]))) {
            $pdo->prepare('DELETE FROM calendar_remember_tokens WHERE selector = ? AND user_id = 2')->execute([$parts[1]]);
            $pdo->commit();
            remember_cookie('', time() - 3600);
            return;
        }
        $token = bin2hex(random_bytes(32));
        $csrf = bin2hex(random_bytes(32));
        $pdo->prepare('UPDATE calendar_remember_tokens SET token_hash = ?, csrf_hash = ? WHERE selector = ?')->execute([hash('sha256', $token), hash('sha256', $csrf), $parts[1]]);
        $pdo->commit();
        authenticate($user);
        $_SESSION['csrf'] = $csrf;
        $_SESSION['restored_csrf_hash'] = $row['csrf_hash'];
        $_SESSION['remember_selector'] = $parts[1];
        $_SESSION['remember_expires'] = (int) $row['expires_at'];
        remember_cookie($parts[1] . '.' . $token, (int) $row['expires_at']);
    } catch (Throwable $error) { if ($pdo->inTransaction()) $pdo->rollBack(); throw $error; }
}
