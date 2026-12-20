ALTER TABLE users ADD COLUMN avatar_fallback TEXT NOT NULL DEFAULT 'tree'
    CHECK (avatar_fallback IN (
        'tree', 'reindeer', 'snowman', 'santa', 'mrs-claus',
        'teddy', 'penguin', 'fox', 'gift', 'snowflake'
    ));

ALTER TABLE users ADD COLUMN avatar_photo_key TEXT;
CREATE UNIQUE INDEX users_avatar_photo_key ON users (avatar_photo_key);

CREATE TABLE auth_sessions (
    id TEXT PRIMARY KEY NOT NULL,
    user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    expires_at INTEGER NOT NULL
);
CREATE INDEX auth_sessions_expires_at ON auth_sessions (expires_at);
CREATE INDEX auth_sessions_user_id ON auth_sessions (user_id);
