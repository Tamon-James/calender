<?php
declare(strict_types=1);
if (PHP_SAPI !== 'cli') { http_response_code(404); exit; }
$password = stream_get_contents(STDIN);
if (strlen($password) < 12 || strlen($password) > 72) { fwrite(STDERR, "Password must be 12-72 bytes.\n"); exit(1); }
echo password_hash($password, PASSWORD_DEFAULT) . "\n";
