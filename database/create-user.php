<?php
declare(strict_types=1);
if (PHP_SAPI !== 'cli') { http_response_code(404); exit; }
ini_set('display_errors', '0');
$username = $argv[1] ?? '';
if ($argc !== 2 || !preg_match('/^[a-zA-Z0-9_.-]{3,64}$/D', $username)) {
    fwrite(STDERR, "Usage: php database/create-user.php USERNAME < password-input\nUsername: 3-64 ASCII letters, digits, _, . or -\n");
    exit(1);
}
if (stream_isatty(STDIN)) {
    fwrite(STDERR, "Read the password securely and pipe it to stdin. See database/README.md.\n");
    exit(1);
}
$password = stream_get_contents(STDIN, 73);
if (strlen($password) < 12 || strlen($password) > 72) {
    fwrite(STDERR, "Password must be 12-72 bytes, with no trailing newline.\n");
    exit(1);
}
$configPath = getenv('CALENDAR_CONFIG') ?: dirname(__DIR__) . '/config.local.php';
if (!is_file($configPath)) {
    fwrite(STDERR, "Create the private config.local.php first.\n");
    exit(1);
}
try {
    require dirname(__DIR__) . '/app/bootstrap.php';
    $query = db()->prepare('INSERT INTO calendar_users (id, username, password_hash) VALUES (1, ?, ?)');
    $query->execute([$username, password_hash($password, PASSWORD_DEFAULT)]);
    echo "Account created. Sign in through the calendar website.\n";
} catch (PDOException $error) {
    fwrite(STDERR, $error->getCode() === '23000' ? "An account already exists. No changes were made.\n" : "Account creation failed. Check database configuration and schema.sql.\n");
    exit(1);
} catch (Throwable $error) {
    fwrite(STDERR, "Account creation failed. Check the private configuration and PHP modules.\n");
    exit(1);
}
