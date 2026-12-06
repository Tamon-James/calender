UPDATE calendar_users
SET password_hash = 'REPLACE_WITH_PASSWORD_HASH',
    session_version = session_version + 1
WHERE id = 1;
