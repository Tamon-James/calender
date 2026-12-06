CREATE TABLE IF NOT EXISTS calendar_todos (
    user_id TINYINT UNSIGNED NOT NULL,
    id VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    todo_date DATE NOT NULL,
    title VARCHAR(200) NOT NULL,
    done TINYINT UNSIGNED NOT NULL DEFAULT 0,
    version INT UNSIGNED NOT NULL DEFAULT 1,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (user_id, id),
    KEY calendar_todo_dates (user_id, todo_date),
    CONSTRAINT calendar_todos_owner FOREIGN KEY (user_id) REFERENCES calendar_users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
