-- Frozen In Flames: Ignition
-- Migration 001: initial full-stack schema.
--
-- Target: a SQL database supporting timestamptz, jsonb, bytea, and
-- bigserial column types. Run migrations in filename order, exactly
-- once each, inside the deployment process. The migration runner (or
-- the operator) records which files have been applied; this file does
-- not create a bookkeeping table of its own.
--
-- Conventions used across every migration:
--   * Money is stored as integer cents. Percentages are numeric.
--   * Content hashes are lowercase hexadecimal SHA-256 digests.
--   * Passphrases and bearer tokens are never stored in plain text;
--     only salted passphrase hashes and token hashes are stored.
--   * Timestamps are timestamptz and are set by the database clock.

BEGIN;

-- ---------------------------------------------------------------------
-- Accounts
-- ---------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS users (
    id           bigserial PRIMARY KEY,
    handle       text NOT NULL UNIQUE
                 CHECK (handle ~ '^[a-z0-9_]{3,32}$'),
    display_name text NOT NULL DEFAULT '',
    pass_hash    text NOT NULL,
    bio          text NOT NULL DEFAULT '' CHECK (char_length(bio) <= 1000),
    created_at   timestamptz NOT NULL DEFAULT now(),
    updated_at   timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS sessions (
    token_hash text PRIMARY KEY
               CHECK (token_hash ~ '^[a-f0-9]{64}$'),
    user_id    bigint NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    created_at timestamptz NOT NULL DEFAULT now(),
    expires_at timestamptz NOT NULL,
    last_seen_at timestamptz,
    revoked_at timestamptz,
    CHECK (expires_at > created_at)
);

CREATE INDEX IF NOT EXISTS sessions_user_id_idx
    ON sessions (user_id);
CREATE INDEX IF NOT EXISTS sessions_expires_at_idx
    ON sessions (expires_at);

-- ---------------------------------------------------------------------
-- Projects and audio
-- ---------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS projects (
    id                bigserial PRIMARY KEY,
    owner_id          bigint NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    client_project_id text NOT NULL,
    title             text NOT NULL DEFAULT 'Untitled'
                      CHECK (char_length(title) <= 200),
    document          jsonb NOT NULL DEFAULT '{}'::jsonb,
    bpm               numeric(8, 3) CHECK (bpm IS NULL OR bpm > 0),
    musical_key       text,
    mode              text,
    visibility        text NOT NULL DEFAULT 'private'
                      CHECK (visibility IN ('private', 'unlisted', 'public')),
    created_at        timestamptz NOT NULL DEFAULT now(),
    updated_at        timestamptz NOT NULL DEFAULT now(),
    UNIQUE (owner_id, client_project_id)
);

CREATE INDEX IF NOT EXISTS projects_owner_updated_idx
    ON projects (owner_id, updated_at DESC, id DESC);

CREATE TABLE IF NOT EXISTS audio_blobs (
    sha256       text PRIMARY KEY CHECK (sha256 ~ '^[a-f0-9]{64}$'),
    owner_id     bigint REFERENCES users (id) ON DELETE SET NULL,
    content_type text NOT NULL DEFAULT 'audio/wav',
    byte_size    bigint NOT NULL CHECK (byte_size >= 0),
    data         bytea NOT NULL,
    created_at   timestamptz NOT NULL DEFAULT now(),
    CHECK (byte_size = octet_length(data))
);

CREATE INDEX IF NOT EXISTS audio_blobs_owner_idx
    ON audio_blobs (owner_id, created_at DESC);

-- ---------------------------------------------------------------------
-- Published songs, likes, and comments
-- ---------------------------------------------------------------------
-- songs.video_id is declared here as a plain column so the publish
-- path can carry it from the start. Migration 002 creates the video
-- table and adds the foreign key that constrains this column.

CREATE TABLE IF NOT EXISTS songs (
    id           bigserial PRIMARY KEY,
    artist_id    bigint NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    project_id   bigint REFERENCES projects (id) ON DELETE SET NULL,
    title        text NOT NULL DEFAULT 'Untitled'
                 CHECK (char_length(title) <= 200),
    audio_sha256 text REFERENCES audio_blobs (sha256) ON DELETE SET NULL,
    video_id     bigint,
    bpm          numeric(8, 3) CHECK (bpm IS NULL OR bpm > 0),
    musical_key  text,
    mode         text,
    plays        bigint NOT NULL DEFAULT 0 CHECK (plays >= 0),
    search_text  text NOT NULL DEFAULT '',
    provenance   jsonb,
    visibility   text NOT NULL DEFAULT 'public'
                 CHECK (visibility IN ('private', 'unlisted', 'public')),
    published_at timestamptz NOT NULL DEFAULT now(),
    created_at   timestamptz NOT NULL DEFAULT now(),
    updated_at   timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS songs_feed_idx
    ON songs (visibility, published_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS songs_artist_idx
    ON songs (artist_id, published_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS songs_project_idx
    ON songs (project_id);
CREATE INDEX IF NOT EXISTS songs_audio_idx
    ON songs (audio_sha256);

CREATE TABLE IF NOT EXISTS likes (
    song_id    bigint NOT NULL REFERENCES songs (id) ON DELETE CASCADE,
    user_id    bigint NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (song_id, user_id)
);

CREATE INDEX IF NOT EXISTS likes_user_idx
    ON likes (user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS comments (
    id         bigserial PRIMARY KEY,
    song_id    bigint NOT NULL REFERENCES songs (id) ON DELETE CASCADE,
    user_id    bigint NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    body       text NOT NULL CHECK (char_length(body) BETWEEN 1 AND 1000),
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    deleted_at timestamptz
);

CREATE INDEX IF NOT EXISTS comments_song_idx
    ON comments (song_id, created_at ASC, id ASC);

-- ---------------------------------------------------------------------
-- Collaboration operations and the provenance ledger
-- ---------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS collab_ops (
    id           bigserial PRIMARY KEY,
    room_id      text NOT NULL CHECK (char_length(room_id) BETWEEN 1 AND 128),
    actor_id     bigint REFERENCES users (id) ON DELETE SET NULL,
    client_op_id text,
    op           jsonb NOT NULL,
    created_at   timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS collab_ops_room_idx
    ON collab_ops (room_id, id ASC);
CREATE UNIQUE INDEX IF NOT EXISTS collab_ops_client_op_idx
    ON collab_ops (room_id, client_op_id)
    WHERE client_op_id IS NOT NULL;

-- Append-only hash chain. Each entry commits to the previous entry
-- hash plus its own payload; the server computes entry_hash and must
-- never update or delete a row in this table.
CREATE TABLE IF NOT EXISTS ledger (
    id           bigserial PRIMARY KEY,
    prev_hash    text NOT NULL,
    entry_hash   text NOT NULL UNIQUE,
    actor_id     bigint REFERENCES users (id) ON DELETE SET NULL,
    kind         text NOT NULL,
    subject_type text,
    subject_id   text,
    payload      jsonb NOT NULL DEFAULT '{}'::jsonb,
    created_at   timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS ledger_subject_idx
    ON ledger (subject_type, subject_id, id ASC);
CREATE INDEX IF NOT EXISTS ledger_kind_idx
    ON ledger (kind, id ASC);

-- ---------------------------------------------------------------------
-- Releases, earnings, and withdrawals
-- ---------------------------------------------------------------------
-- A release row records a delivery package and its intake state.
-- Store delivery itself requires distributor credentials held by the
-- artist, so a release can honestly sit in 'received' until that
-- credential step happens outside this schema.

CREATE TABLE IF NOT EXISTS releases (
    id           bigserial PRIMARY KEY,
    song_id      bigint REFERENCES songs (id) ON DELETE SET NULL,
    owner_id     bigint NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    title        text NOT NULL DEFAULT 'Untitled'
                 CHECK (char_length(title) <= 200),
    status       text NOT NULL DEFAULT 'draft'
                 CHECK (status IN ('draft', 'received', 'delivered', 'failed')),
    metadata     jsonb NOT NULL DEFAULT '{}'::jsonb,
    splits       jsonb NOT NULL DEFAULT '[]'::jsonb,
    provenance   jsonb,
    created_at   timestamptz NOT NULL DEFAULT now(),
    updated_at   timestamptz NOT NULL DEFAULT now(),
    delivered_at timestamptz
);

CREATE INDEX IF NOT EXISTS releases_owner_idx
    ON releases (owner_id, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS releases_song_idx
    ON releases (song_id);
CREATE INDEX IF NOT EXISTS releases_status_idx
    ON releases (status, created_at ASC);

-- One row per reported earning period. gross_cents is the full amount
-- reported, pool_cents is the amount available to split, and
-- artist_cents is the artist share after the percentage split.
-- Splits are paid from the first dollar: there is no recoupment and
-- no debt column anywhere in this schema, by design.
CREATE TABLE IF NOT EXISTS earnings (
    id           bigserial PRIMARY KEY,
    release_id   bigint REFERENCES releases (id) ON DELETE SET NULL,
    song_id      bigint REFERENCES songs (id) ON DELETE SET NULL,
    artist_id    bigint NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    period_start date,
    period_end   date,
    gross_cents  bigint NOT NULL DEFAULT 0 CHECK (gross_cents >= 0),
    pool_cents   bigint NOT NULL DEFAULT 0 CHECK (pool_cents >= 0),
    artist_cents bigint NOT NULL DEFAULT 0 CHECK (artist_cents >= 0),
    currency     char(3) NOT NULL DEFAULT 'USD',
    source       text NOT NULL DEFAULT '',
    created_at   timestamptz NOT NULL DEFAULT now(),
    CHECK (pool_cents <= gross_cents),
    CHECK (artist_cents <= pool_cents),
    CHECK (period_end IS NULL OR period_start IS NULL
           OR period_end >= period_start)
);

CREATE INDEX IF NOT EXISTS earnings_artist_idx
    ON earnings (artist_id, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS earnings_song_idx
    ON earnings (song_id, created_at DESC);
CREATE INDEX IF NOT EXISTS earnings_release_idx
    ON earnings (release_id);

-- destination_ref is an opaque reference to payout details held by
-- the payout provider or the artist. Raw bank or card details are
-- never stored in this table.
CREATE TABLE IF NOT EXISTS withdrawals (
    id              bigserial PRIMARY KEY,
    user_id         bigint NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    amount_cents    bigint NOT NULL CHECK (amount_cents > 0),
    currency        char(3) NOT NULL DEFAULT 'USD',
    status          text NOT NULL DEFAULT 'requested'
                    CHECK (status IN ('requested', 'approved', 'paid',
                                      'rejected', 'cancelled')),
    destination_ref text,
    requested_at    timestamptz NOT NULL DEFAULT now(),
    decided_at      timestamptz,
    paid_at         timestamptz
);

CREATE INDEX IF NOT EXISTS withdrawals_user_idx
    ON withdrawals (user_id, requested_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS withdrawals_status_idx
    ON withdrawals (status, requested_at ASC);

COMMIT;
