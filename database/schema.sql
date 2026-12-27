CREATE TABLE IF NOT EXISTS calendar_users (
    id TINYINT UNSIGNED NOT NULL,
    username VARCHAR(64) NOT NULL,
    password_hash VARCHAR(255) NOT NULL,
    revision BIGINT UNSIGNED NOT NULL DEFAULT 0,
    session_version INT UNSIGNED NOT NULL DEFAULT 1,
    todo_carry_from DATE NULL DEFAULT NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (id),
    UNIQUE KEY calendar_username (username)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS calendar_events (
    user_id TINYINT UNSIGNED NOT NULL,
    id VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    title VARCHAR(160) NOT NULL DEFAULT '',
    start_date DATE NOT NULL,
    end_date DATE NOT NULL,
    start_time CHAR(5) NOT NULL DEFAULT '',
    end_time CHAR(5) NOT NULL DEFAULT '',
    color CHAR(7) NOT NULL,
    note MEDIUMTEXT NOT NULL,
    links_json MEDIUMTEXT NOT NULL,
    version INT UNSIGNED NOT NULL DEFAULT 1,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (user_id, id),
    KEY calendar_dates (user_id, start_date, end_date),
    CONSTRAINT calendar_events_owner FOREIGN KEY (user_id) REFERENCES calendar_users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS calendar_login_limits (
    bucket CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    attempts INT UNSIGNED NOT NULL DEFAULT 0,
    window_start BIGINT UNSIGNED NOT NULL,
    PRIMARY KEY (bucket)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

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

CREATE TABLE IF NOT EXISTS calendar_remember_tokens (
 selector CHAR(32) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
 user_id TINYINT UNSIGNED NOT NULL,
 token_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 session_version INT UNSIGNED NOT NULL,
 expires_at BIGINT UNSIGNED NOT NULL,
 FOREIGN KEY (user_id) REFERENCES calendar_users(id) ON DELETE CASCADE
) ENGINE=InnoDB;

