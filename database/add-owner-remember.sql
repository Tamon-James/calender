CREATE TABLE IF NOT EXISTS calendar_remember_tokens (
 selector CHAR(32) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
 user_id TINYINT UNSIGNED NOT NULL,
 token_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 session_version INT UNSIGNED NOT NULL,
 expires_at BIGINT UNSIGNED NOT NULL,
 FOREIGN KEY (user_id) REFERENCES calendar_users(id) ON DELETE CASCADE
) ENGINE=InnoDB;
