<?php
declare(strict_types=1);

// Owner login persistence uses a separate cookie and the existing token table.
// A deployment without the token table keeps the original session-only login.
function owner_remember_available(): bool
{
    static $available = null;
    if ($available !== null) return $available;
    try {
        db()->query('SELECT selector FROM calendar_remember_tokens LIMIT 0');
        return $available = true;
    } catch (PDOException $error) {
        if ($error->getCode() !== '42S02') throw $error;
        return $available = false;
    }
}

function owner_remember_cookie(string $value, int $expires): void
{
    setcookie('calendar_owner_remember', $value, ['expires' => $expires, 'path' => session_get_cookie_params()['path'], 'secure' => true, 'httponly' => true, 'samesite' => 'Strict']);
}

function owner_remember_parts(): ?array
{
    $value = $_COOKIE['calendar_owner_remember'] ?? '';
    return is_string($value) && preg_match('/^([a-f0-9]{32})\.([a-f0-9]{64})$/D', $value, $parts) ? $parts : null;
}

function forget_owner_browser(): void
{
    $parts = owner_remember_parts();
    $selector = $_SESSION['owner_remember_selector'] ?? null;
    if (($selector || $parts) && owner_remember_available()) {
        if ($selector) {
            db()->prepare('DELETE FROM calendar_remember_tokens WHERE selector = ? AND user_id = 1')->execute([$selector]);
        } elseif ($parts) {
            db()->prepare('DELETE FROM calendar_remember_tokens WHERE selector = ? AND user_id = 1 AND token_hash = ?')->execute([$parts[1], hash('sha256', $parts[2])]);
        }
    }
    if (isset($_COOKIE['calendar_owner_remember'])) owner_remember_cookie('', time() - 3600);
    unset($_SESSION['owner_remember_selector']);
}

function issue_owner_remember(array $user): void
{
    $selector = bin2hex(random_bytes(16));
    $token = bin2hex(random_bytes(32));
    $expires = time() + 2592000;
    db()->prepare('INSERT INTO calendar_remember_tokens (selector, user_id, token_hash, session_version, expires_at) VALUES (?, 1, ?, ?, ?)')->execute([$selector, hash('sha256', $token), $user['session_version'], $expires]);
    $_SESSION['owner_remember_selector'] = $selector;
    owner_remember_cookie($selector . '.' . $token, $expires);
}

function valid_owner_remember(array $user): bool
{
    $parts = owner_remember_parts();
    if (!$parts || !owner_remember_available()) return false;
    if (isset($_SESSION['owner_remember_selector']) && !hash_equals($_SESSION['owner_remember_selector'], $parts[1])) return false;
    $query = db()->prepare('SELECT token_hash, expires_at FROM calendar_remember_tokens WHERE selector = ? AND user_id = 1 AND session_version = ?');
    $query->execute([$parts[1], $user['session_version']]);
    $row = $query->fetch();
    return $row && (int) $row['expires_at'] > time() && hash_equals($row['token_hash'], hash('sha256', $parts[2]));
}

function restore_owner_remember(): void
{
    if (!isset($_COOKIE['calendar_owner_remember']) || empty($_SERVER['HTTPS']) || $_SERVER['HTTPS'] === 'off') return;
    $user = db()->query('SELECT * FROM calendar_users WHERE id = 1')->fetch();
    if (!$user || !valid_owner_remember($user)) { forget_owner_browser(); return; }
    // The owner token has a fixed expiry and is not rotated during restoration:
    // simultaneous cold-start tabs cannot invalidate each other's valid cookie.
    // A password login always revokes the browser's old token and issues a new one.
    authenticate($user);
    $_SESSION['owner_remember_selector'] = owner_remember_parts()[1];
}
