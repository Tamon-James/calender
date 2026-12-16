ALTER TABLE calendar_remember_tokens ADD csrf_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NULL;

CREATE TABLE calendar_companion_requests (
    user_id TINYINT UNSIGNED NOT NULL,
    request_id VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    payload_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    events_added SMALLINT UNSIGNED NOT NULL,
    todos_added SMALLINT UNSIGNED NOT NULL,
    skipped SMALLINT UNSIGNED NOT NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (user_id, request_id),
    FOREIGN KEY (user_id) REFERENCES calendar_users(id) ON DELETE CASCADE
) ENGINE=InnoDB;
