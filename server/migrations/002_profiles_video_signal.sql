-- Frozen In Flames: Ignition
-- Migration 002: public profiles, follows, video, and room signaling.
--
-- Run after 001_init.sql. Same conventions: SQL database with
-- timestamptz, jsonb, bytea, and bigserial types; hashes are lowercase
-- hexadecimal SHA-256 digests; money is integer cents.

BEGIN;

-- ---------------------------------------------------------------------
-- Public profile fields on the account row
-- ---------------------------------------------------------------------
-- handle, display_name, pass_hash, and bio already exist from
-- migration 001. This migration adds the public-facing profile
-- surface: artwork references (by content hash), location, a link,
-- and a visibility switch.

ALTER TABLE users ADD COLUMN IF NOT EXISTS avatar_sha256 text
    CHECK (avatar_sha256 IS NULL OR avatar_sha256 ~ '^[a-f0-9]{64}$');
ALTER TABLE users ADD COLUMN IF NOT EXISTS banner_sha256 text
    CHECK (banner_sha256 IS NULL OR banner_sha256 ~ '^[a-f0-9]{64}$');
ALTER TABLE users ADD COLUMN IF NOT EXISTS location text NOT NULL DEFAULT ''
    CHECK (char_length(location) <= 120);
ALTER TABLE users ADD COLUMN IF NOT EXISTS website text NOT NULL DEFAULT ''
    CHECK (char_length(website) <= 300);
ALTER TABLE users ADD COLUMN IF NOT EXISTS is_public boolean NOT NULL DEFAULT true;

CREATE INDEX IF NOT EXISTS users_public_handle_idx
    ON users (is_public, handle);

-- ---------------------------------------------------------------------
-- Follows
-- ---------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS follows (
    follower_id bigint NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    followee_id bigint NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    created_at  timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (follower_id, followee_id),
    CHECK (follower_id <> followee_id)
);

CREATE INDEX IF NOT EXISTS follows_followee_idx
    ON follows (followee_id, created_at DESC);
CREATE INDEX IF NOT EXISTS follows_follower_idx
    ON follows (follower_id, created_at DESC);

-- ---------------------------------------------------------------------
-- Video blobs
-- ---------------------------------------------------------------------
-- Rendered visualizer video and uploaded video, content-addressed by
-- SHA-256 like audio. A song points at at most one primary video
-- through songs.video_id; the foreign key is added below now that
-- this table exists.

CREATE TABLE IF NOT EXISTS video_blobs (
    id           bigserial PRIMARY KEY,
    sha256       text NOT NULL UNIQUE CHECK (sha256 ~ '^[a-f0-9]{64}$'),
    owner_id     bigint REFERENCES users (id) ON DELETE SET NULL,
    content_type text NOT NULL DEFAULT 'video/mp4',
    byte_size    bigint NOT NULL CHECK (byte_size >= 0),
    data         bytea NOT NULL,
    duration_ms  bigint CHECK (duration_ms IS NULL OR duration_ms >= 0),
    width        integer CHECK (width IS NULL OR width > 0),
    height       integer CHECK (height IS NULL OR height > 0),
    created_at   timestamptz NOT NULL DEFAULT now(),
    CHECK (byte_size = octet_length(data))
);

CREATE INDEX IF NOT EXISTS video_blobs_owner_idx
    ON video_blobs (owner_id, created_at DESC);

ALTER TABLE songs
    ADD CONSTRAINT songs_video_id_fk
    FOREIGN KEY (video_id) REFERENCES video_blobs (id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS songs_video_idx
    ON songs (video_id);

-- ---------------------------------------------------------------------
-- Collaboration signaling
-- ---------------------------------------------------------------------
-- Short-lived room signaling for peer connections: session offers,
-- answers, network candidates, and presence. Rows are a relay log,
-- not a permanent record; expires_at lets a cleanup pass delete old
-- signals without touching collab_ops, which is the durable edit log.

CREATE TABLE IF NOT EXISTS collab_signals (
    id           bigserial PRIMARY KEY,
    room_id      text NOT NULL CHECK (char_length(room_id) BETWEEN 1 AND 128),
    sender_id    bigint REFERENCES users (id) ON DELETE SET NULL,
    recipient_id bigint REFERENCES users (id) ON DELETE SET NULL,
    kind         text NOT NULL
                 CHECK (kind IN ('offer', 'answer', 'candidate',
                                 'presence', 'leave')),
    payload      jsonb NOT NULL DEFAULT '{}'::jsonb,
    created_at   timestamptz NOT NULL DEFAULT now(),
    expires_at   timestamptz NOT NULL DEFAULT (now() + interval '1 hour'),
    CHECK (expires_at > created_at)
);

CREATE INDEX IF NOT EXISTS collab_signals_room_idx
    ON collab_signals (room_id, id ASC);
CREATE INDEX IF NOT EXISTS collab_signals_recipient_idx
    ON collab_signals (recipient_id, id ASC);
CREATE INDEX IF NOT EXISTS collab_signals_expires_idx
    ON collab_signals (expires_at);

COMMIT;
