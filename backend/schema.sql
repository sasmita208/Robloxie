CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY NOT NULL,
    name TEXT NOT NULL,
    email TEXT NOT NULL COLLATE NOCASE UNIQUE,
    password_hash TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS "groups" (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    owner_id TEXT NOT NULL REFERENCES users (id),
    UNIQUE (owner_id, name)
);

CREATE TABLE IF NOT EXISTS participants (
    id INTEGER PRIMARY KEY,
    group_id INTEGER NOT NULL REFERENCES "groups" (id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES users (id),
    UNIQUE (group_id, user_id),
    UNIQUE (group_id, id)
);

CREATE TABLE IF NOT EXISTS wishlists (
    id INTEGER PRIMARY KEY,
    participant_id INTEGER NOT NULL UNIQUE REFERENCES participants (id) ON DELETE CASCADE,
    details TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS restrictions (
    id INTEGER PRIMARY KEY,
    group_id INTEGER NOT NULL,
    first_participant_id INTEGER NOT NULL,
    second_participant_id INTEGER NOT NULL,
    CHECK (first_participant_id < second_participant_id),
    UNIQUE (group_id, first_participant_id, second_participant_id),
    FOREIGN KEY (group_id, first_participant_id)
        REFERENCES participants (group_id, id) ON DELETE CASCADE,
    FOREIGN KEY (group_id, second_participant_id)
        REFERENCES participants (group_id, id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS assignments (
    id INTEGER PRIMARY KEY,
    group_id INTEGER NOT NULL,
    giver_id INTEGER NOT NULL,
    recipient_id INTEGER NOT NULL,
    CHECK (giver_id <> recipient_id),
    UNIQUE (group_id, giver_id),
    UNIQUE (group_id, recipient_id),
    FOREIGN KEY (group_id, giver_id)
        REFERENCES participants (group_id, id) ON DELETE CASCADE,
    FOREIGN KEY (group_id, recipient_id)
        REFERENCES participants (group_id, id) ON DELETE CASCADE
);

