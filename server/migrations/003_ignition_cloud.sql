-- Frozen In Flames: Ignition
-- Migration 003: Ignition cloud layer.
--
-- Run after 002_profiles_video_signal.sql. This migration adds the
-- unified content-addressed blob store, project version history,
-- publish packets, and royalty contracts with per-payee payouts. It
-- also backfills the unified store from the audio and video tables
-- created by the earlier migrations, so existing uploads keep working
-- through the single blob endpoint described in API.md.
--
-- Same conventions: SQL database with timestamptz, jsonb, bytea, and
-- bigserial types; hashes are lowercase hexadecimal SHA-256 digests;
-- money is integer cents; percentages are numeric.

BEGIN;

-- ---------------------------------------------------------------------
-- Unified content-addressed blobs
-- ---------------------------------------------------------------------
-- One row per distinct byte sequence, keyed by its SHA-256 digest.
-- Identical uploads deduplicate to a single row; blob_owners records
-- which accounts reference each blob and in what role, so download
-- permission and cleanup can be decided per owner without copying
-- bytes.

CREATE TABLE IF NOT EXISTS content_blobs (
    sha256           text PRIMARY KEY CHECK (sha256 ~ '^[a-f0-9]{64}$'),
    content_type     text NOT NULL DEFAULT 'application/octet-stream',
    byte_size        bigint NOT NULL CHECK (byte_size >= 0),
    data             bytea NOT NULL,
    created_at       timestamptz NOT NULL DEFAULT now(),
    last_accessed_at timestamptz,
    CHECK (byte_size = octet_length(data))
);

CREATE TABLE IF NOT EXISTS blob_owners (
    sha256     text NOT NULL REFERENCES content_blobs (sha256) ON DELETE CASCADE,
    user_id    bigint NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    kind       text NOT NULL DEFAULT 'asset'
               CHECK (kind IN ('audio', 'video', 'image', 'project', 'asset')),
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (sha256, user_id, kind)
);

CREATE INDEX IF NOT EXISTS blob_owners_user_idx
    ON blob_owners (user_id, created_at DESC);

-- Backfill from the phase 1 and phase 2 blob tables. The original
-- audio_blobs and video_blobs rows are kept: songs still reference
-- them directly, and this backfill only adds the unified view.
INSERT INTO content_blobs (sha256, content_type, byte_size, data, created_at)
SELECT sha256, content_type, byte_size, data, created_at
FROM audio_blobs
ON CONFLICT (sha256) DO NOTHING;

INSERT INTO content_blobs (sha256, content_type, byte_size, data, created_at)
SELECT sha256, content_type, byte_size, data, created_at
FROM video_blobs
ON CONFLICT (sha256) DO NOTHING;

INSERT INTO blob_owners (sha256, user_id, kind, created_at)
SELECT sha256, owner_id, 'audio', created_at
FROM audio_blobs
WHERE owner_id IS NOT NULL
ON CONFLICT (sha256, user_id, kind) DO NOTHING;

INSERT INTO blob_owners (sha256, user_id, kind, created_at)
SELECT sha256, owner_id, 'video', created_at
FROM video_blobs
WHERE owner_id IS NOT NULL
ON CONFLICT (sha256, user_id, kind) DO NOTHING;

-- ---------------------------------------------------------------------
-- Project version history
-- ---------------------------------------------------------------------
-- Every saved project document can keep an immutable version row.
-- document_sha256 is the SHA-256 digest of the canonical document
-- bytes, so a version can be verified without trusting the row.

CREATE TABLE IF NOT EXISTS project_versions (
    id              bigserial PRIMARY KEY,
    project_id      bigint NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
    owner_id        bigint NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    version         integer NOT NULL CHECK (version > 0),
    document        jsonb NOT NULL,
    document_sha256 text CHECK (document_sha256 IS NULL
                                OR document_sha256 ~ '^[a-f0-9]{64}$'),
    note            text NOT NULL DEFAULT '' CHECK (char_length(note) <= 500),
    created_at      timestamptz NOT NULL DEFAULT now(),
    UNIQUE (project_id, version)
);

CREATE INDEX IF NOT EXISTS project_versions_project_idx
    ON project_versions (project_id, version DESC);
CREATE INDEX IF NOT EXISTS project_versions_owner_idx
    ON project_versions (owner_id, created_at DESC);

-- ---------------------------------------------------------------------
-- Ignition packets
-- ---------------------------------------------------------------------
-- The publish packet: proof of origin for a song or project, chained
-- to the previous packet hash and mirrored into the ledger table.
-- packet_hash commits to the payload; prev_hash commits to history.
-- A packet is only marked verified after the server recomputes the
-- hash from the submitted payload and it matches.

CREATE TABLE IF NOT EXISTS ignition_packets (
    id           bigserial PRIMARY KEY,
    owner_id     bigint NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    song_id      bigint REFERENCES songs (id) ON DELETE SET NULL,
    project_id   bigint REFERENCES projects (id) ON DELETE SET NULL,
    packet_hash  text NOT NULL UNIQUE,
    prev_hash    text NOT NULL DEFAULT 'genesis',
    audio_sha256 text CHECK (audio_sha256 IS NULL
                             OR audio_sha256 ~ '^[a-f0-9]{64}$'),
    payload      jsonb NOT NULL DEFAULT '{}'::jsonb,
    status       text NOT NULL DEFAULT 'received'
                 CHECK (status IN ('received', 'verified', 'rejected')),
    created_at   timestamptz NOT NULL DEFAULT now(),
    verified_at  timestamptz
);

CREATE INDEX IF NOT EXISTS ignition_packets_owner_idx
    ON ignition_packets (owner_id, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS ignition_packets_song_idx
    ON ignition_packets (song_id);
CREATE INDEX IF NOT EXISTS ignition_packets_project_idx
    ON ignition_packets (project_id);
CREATE INDEX IF NOT EXISTS ignition_packets_status_idx
    ON ignition_packets (status, created_at ASC);

-- ---------------------------------------------------------------------
-- Royalty contracts and payouts
-- ---------------------------------------------------------------------
-- A contract fixes the percentage splits for a song (and optionally
-- one release of it). splits is a list of payees with percentages;
-- total_pct is their sum and may not exceed 100. no_recoupment is
-- always true: splits are paid from the first dollar, with no
-- recoupment and no debt, and the check constraint keeps it that way
-- at the schema level.
--
-- royalty_payouts breaks one earnings row down per payee, so every
-- cent owed to every person is a row that can be audited, reported,
-- and settled through withdrawals.

CREATE TABLE IF NOT EXISTS royalty_contracts (
    id             bigserial PRIMARY KEY,
    song_id        bigint NOT NULL REFERENCES songs (id) ON DELETE CASCADE,
    release_id     bigint REFERENCES releases (id) ON DELETE SET NULL,
    owner_id       bigint NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    splits         jsonb NOT NULL DEFAULT '[]'::jsonb,
    total_pct      numeric(7, 4) NOT NULL DEFAULT 0
                   CHECK (total_pct >= 0 AND total_pct <= 100),
    no_recoupment  boolean NOT NULL DEFAULT true CHECK (no_recoupment = true),
    terms          jsonb NOT NULL DEFAULT '{}'::jsonb,
    effective_at   timestamptz NOT NULL DEFAULT now(),
    superseded_at  timestamptz,
    created_at     timestamptz NOT NULL DEFAULT now(),
    updated_at     timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS royalty_contracts_song_idx
    ON royalty_contracts (song_id, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS royalty_contracts_owner_idx
    ON royalty_contracts (owner_id, created_at DESC);
CREATE INDEX IF NOT EXISTS royalty_contracts_release_idx
    ON royalty_contracts (release_id);

CREATE TABLE IF NOT EXISTS royalty_payouts (
    id           bigserial PRIMARY KEY,
    contract_id  bigint NOT NULL
                 REFERENCES royalty_contracts (id) ON DELETE CASCADE,
    earning_id   bigint REFERENCES earnings (id) ON DELETE SET NULL,
    payee_id     bigint REFERENCES users (id) ON DELETE SET NULL,
    payee_handle text NOT NULL DEFAULT '',
    payee_name   text NOT NULL DEFAULT '',
    pct          numeric(7, 4) NOT NULL DEFAULT 0
                 CHECK (pct >= 0 AND pct <= 100),
    amount_cents bigint NOT NULL DEFAULT 0 CHECK (amount_cents >= 0),
    currency     char(3) NOT NULL DEFAULT 'USD',
    status       text NOT NULL DEFAULT 'owed'
                 CHECK (status IN ('owed', 'payable', 'paid', 'held')),
    created_at   timestamptz NOT NULL DEFAULT now(),
    paid_at      timestamptz
);

CREATE INDEX IF NOT EXISTS royalty_payouts_contract_idx
    ON royalty_payouts (contract_id, created_at ASC, id ASC);
CREATE INDEX IF NOT EXISTS royalty_payouts_payee_idx
    ON royalty_payouts (payee_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS royalty_payouts_earning_idx
    ON royalty_payouts (earning_id);

COMMIT;
