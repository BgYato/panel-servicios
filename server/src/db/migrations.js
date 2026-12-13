/**
 * Migraciones del esquema. NUNCA modifiques una migración ya aplicada:
 * agrega una nueva con el siguiente número de versión.
 * Todas las fechas se guardan como epoch en milisegundos (INTEGER).
 */
export const migrations = [
  {
    version: 1,
    name: 'esquema inicial',
    sql: `
      CREATE TABLE services (
        id                  INTEGER PRIMARY KEY AUTOINCREMENT,
        slug                TEXT    NOT NULL UNIQUE,
        name                TEXT    NOT NULL,
        type                TEXT    NOT NULL CHECK (type IN ('http', 'tcp', 'heartbeat')),
        group_name          TEXT    NOT NULL DEFAULT 'General',
        description         TEXT    NOT NULL DEFAULT '',
        link                TEXT,
        -- http
        url                 TEXT,
        method              TEXT    NOT NULL DEFAULT 'GET',
        expected_status     TEXT,
        keyword             TEXT,
        -- tcp
        host                TEXT,
        port                INTEGER,
        -- heartbeat
        heartbeat_token     TEXT,
        max_silence_seconds INTEGER NOT NULL DEFAULT 300,
        last_beat_at        INTEGER,
        -- comportamiento
        timeout_ms          INTEGER NOT NULL DEFAULT 5000,
        interval_seconds    INTEGER NOT NULL DEFAULT 60,
        failure_threshold   INTEGER NOT NULL DEFAULT 2,
        container_name      TEXT,
        auto_restart        INTEGER NOT NULL DEFAULT 0,
        enabled             INTEGER NOT NULL DEFAULT 1,
        -- estado actual (desnormalizado para lecturas rápidas)
        status              TEXT    NOT NULL DEFAULT 'pending' CHECK (status IN ('up', 'down', 'pending')),
        status_changed_at   INTEGER,
        last_checked_at     INTEGER,
        last_latency_ms     INTEGER,
        last_message        TEXT,
        created_at          INTEGER NOT NULL,
        updated_at          INTEGER NOT NULL
      );

      CREATE TABLE checks (
        id          INTEGER PRIMARY KEY,
        service_id  INTEGER NOT NULL REFERENCES services(id) ON DELETE CASCADE,
        checked_at  INTEGER NOT NULL,
        status      TEXT    NOT NULL,
        latency_ms  INTEGER,
        message     TEXT
      );
      CREATE INDEX idx_checks_service_time ON checks(service_id, checked_at DESC);
      CREATE INDEX idx_checks_time ON checks(checked_at);

      CREATE TABLE incidents (
        id           INTEGER PRIMARY KEY,
        service_id   INTEGER NOT NULL REFERENCES services(id) ON DELETE CASCADE,
        started_at   INTEGER NOT NULL,
        resolved_at  INTEGER,
        cause        TEXT
      );
      CREATE INDEX idx_incidents_service ON incidents(service_id, started_at DESC);
      CREATE INDEX idx_incidents_open ON incidents(resolved_at) WHERE resolved_at IS NULL;

      CREATE TABLE tasks (
        id          INTEGER PRIMARY KEY AUTOINCREMENT,
        name        TEXT    NOT NULL,
        type        TEXT    NOT NULL CHECK (type IN ('docker_restart', 'http_request', 'status_report')),
        schedule    TEXT    NOT NULL,
        params      TEXT    NOT NULL DEFAULT '{}',
        enabled     INTEGER NOT NULL DEFAULT 1,
        created_at  INTEGER NOT NULL,
        updated_at  INTEGER NOT NULL
      );

      CREATE TABLE task_runs (
        id           INTEGER PRIMARY KEY,
        task_id      INTEGER NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
        trigger      TEXT    NOT NULL CHECK (trigger IN ('schedule', 'manual')),
        started_at   INTEGER NOT NULL,
        finished_at  INTEGER,
        status       TEXT    NOT NULL CHECK (status IN ('running', 'success', 'failed')),
        output       TEXT
      );
      CREATE INDEX idx_task_runs_task ON task_runs(task_id, started_at DESC);

      CREATE TABLE notification_channels (
        id               INTEGER PRIMARY KEY AUTOINCREMENT,
        name             TEXT    NOT NULL,
        type             TEXT    NOT NULL CHECK (type IN ('telegram', 'discord', 'webhook')),
        config           TEXT    NOT NULL,
        on_down          INTEGER NOT NULL DEFAULT 1,
        on_recovery      INTEGER NOT NULL DEFAULT 1,
        on_task_failure  INTEGER NOT NULL DEFAULT 1,
        enabled          INTEGER NOT NULL DEFAULT 1,
        created_at       INTEGER NOT NULL,
        updated_at       INTEGER NOT NULL
      );

      CREATE TABLE audit_log (
        id      INTEGER PRIMARY KEY,
        at      INTEGER NOT NULL,
        actor   TEXT    NOT NULL,
        action  TEXT    NOT NULL,
        target  TEXT,
        detail  TEXT,
        ip      TEXT
      );
      CREATE INDEX idx_audit_at ON audit_log(at DESC);
    `,
  },
  {
    version: 2,
    name: 'correo: canal email, ajustes e historial de envíos',
    sql: `
      -- SQLite no permite modificar un CHECK: se reconstruye la tabla
      CREATE TABLE notification_channels_new (
        id               INTEGER PRIMARY KEY AUTOINCREMENT,
        name             TEXT    NOT NULL,
        type             TEXT    NOT NULL CHECK (type IN ('telegram', 'discord', 'webhook', 'email')),
        config           TEXT    NOT NULL,
        on_down          INTEGER NOT NULL DEFAULT 1,
        on_recovery      INTEGER NOT NULL DEFAULT 1,
        on_task_failure  INTEGER NOT NULL DEFAULT 1,
        enabled          INTEGER NOT NULL DEFAULT 1,
        created_at       INTEGER NOT NULL,
        updated_at       INTEGER NOT NULL
      );
      INSERT INTO notification_channels_new SELECT * FROM notification_channels;
      DROP TABLE notification_channels;
      ALTER TABLE notification_channels_new RENAME TO notification_channels;

      CREATE TABLE settings (
        key         TEXT    PRIMARY KEY,
        value       TEXT    NOT NULL,
        updated_at  INTEGER NOT NULL
      );

      CREATE TABLE email_log (
        id          INTEGER PRIMARY KEY,
        sent_at     INTEGER NOT NULL,
        kind        TEXT    NOT NULL CHECK (kind IN ('manual', 'alert', 'report', 'test')),
        recipients  TEXT    NOT NULL,
        cc          TEXT,
        subject     TEXT    NOT NULL,
        status      TEXT    NOT NULL CHECK (status IN ('sent', 'failed')),
        error       TEXT,
        message_id  TEXT,
        actor       TEXT    NOT NULL
      );
      CREATE INDEX idx_email_log_at ON email_log(sent_at DESC);
    `,
  },
  {
    version: 3,
    name: 'usuarios persistentes, verificación por correo (OTP)',
    sql: `
      CREATE TABLE users (
        id                   INTEGER PRIMARY KEY AUTOINCREMENT,
        username             TEXT    NOT NULL UNIQUE COLLATE NOCASE,
        name                 TEXT    NOT NULL DEFAULT '',
        email                TEXT    UNIQUE COLLATE NOCASE,
        password_hash        TEXT    NOT NULL,
        role                 TEXT    NOT NULL DEFAULT 'admin' CHECK (role IN ('admin', 'viewer')),
        otp_enabled          INTEGER NOT NULL DEFAULT 0,
        active               INTEGER NOT NULL DEFAULT 1,
        must_change_password INTEGER NOT NULL DEFAULT 0,
        session_version      INTEGER NOT NULL DEFAULT 1,
        last_login_at        INTEGER,
        password_changed_at  INTEGER,
        created_at           INTEGER NOT NULL,
        updated_at           INTEGER NOT NULL
      );

      CREATE TABLE auth_challenges (
        id            TEXT    PRIMARY KEY,
        user_id       INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        purpose       TEXT    NOT NULL CHECK (purpose IN ('login', 'enable_otp')),
        code_hash     TEXT    NOT NULL,
        attempts      INTEGER NOT NULL DEFAULT 0,
        expires_at    INTEGER NOT NULL,
        last_sent_at  INTEGER NOT NULL,
        consumed_at   INTEGER,
        created_at    INTEGER NOT NULL
      );
      CREATE INDEX idx_challenges_user ON auth_challenges(user_id);

      -- Nuevo tipo de correo 'security' (códigos de acceso)
      CREATE TABLE email_log_new (
        id          INTEGER PRIMARY KEY,
        sent_at     INTEGER NOT NULL,
        kind        TEXT    NOT NULL CHECK (kind IN ('manual', 'alert', 'report', 'test', 'security')),
        recipients  TEXT    NOT NULL,
        cc          TEXT,
        subject     TEXT    NOT NULL,
        status      TEXT    NOT NULL CHECK (status IN ('sent', 'failed')),
        error       TEXT,
        message_id  TEXT,
        actor       TEXT    NOT NULL
      );
      INSERT INTO email_log_new SELECT * FROM email_log;
      DROP TABLE email_log;
      ALTER TABLE email_log_new RENAME TO email_log;
      CREATE INDEX idx_email_log_at ON email_log(sent_at DESC);
    `,
  },
  {
    version: 4,
    name: 'identidad centralizada: rol usuario, aplicaciones OIDC, accesos y claves de firma',
    sql: `
      -- Nuevo rol "user" (sin acceso al panel) y correo verificado: se reconstruye la tabla
      CREATE TABLE users_new (
        id                   INTEGER PRIMARY KEY AUTOINCREMENT,
        username             TEXT    NOT NULL UNIQUE COLLATE NOCASE,
        name                 TEXT    NOT NULL DEFAULT '',
        email                TEXT    UNIQUE COLLATE NOCASE,
        email_verified       INTEGER NOT NULL DEFAULT 0,
        password_hash        TEXT    NOT NULL,
        role                 TEXT    NOT NULL DEFAULT 'user' CHECK (role IN ('admin', 'viewer', 'user')),
        otp_enabled          INTEGER NOT NULL DEFAULT 0,
        active               INTEGER NOT NULL DEFAULT 1,
        must_change_password INTEGER NOT NULL DEFAULT 0,
        session_version      INTEGER NOT NULL DEFAULT 1,
        last_login_at        INTEGER,
        password_changed_at  INTEGER,
        created_at           INTEGER NOT NULL,
        updated_at           INTEGER NOT NULL
      );
      INSERT INTO users_new (id, username, name, email, email_verified, password_hash, role, otp_enabled, active,
        must_change_password, session_version, last_login_at, password_changed_at, created_at, updated_at)
      SELECT id, username, name, email, otp_enabled, password_hash, role, otp_enabled, active,
        must_change_password, session_version, last_login_at, password_changed_at, created_at, updated_at FROM users;
      -- Los retos OTP en curso se descartan (duran minutos)
      DELETE FROM auth_challenges;
      DROP TABLE users;
      ALTER TABLE users_new RENAME TO users;

      CREATE TABLE oauth_clients (
        id                         INTEGER PRIMARY KEY AUTOINCREMENT,
        client_id                  TEXT    NOT NULL UNIQUE,
        name                       TEXT    NOT NULL,
        description                TEXT    NOT NULL DEFAULT '',
        client_type                TEXT    NOT NULL CHECK (client_type IN ('confidential', 'public')),
        client_secret_hash         TEXT,
        redirect_uris              TEXT    NOT NULL DEFAULT '[]',
        post_logout_redirect_uris  TEXT    NOT NULL DEFAULT '[]',
        home_url                   TEXT,
        access_mode                TEXT    NOT NULL DEFAULT 'restricted' CHECK (access_mode IN ('all', 'restricted')),
        default_role               TEXT    NOT NULL DEFAULT '',
        enabled                    INTEGER NOT NULL DEFAULT 1,
        last_used_at               INTEGER,
        created_at                 INTEGER NOT NULL,
        updated_at                 INTEGER NOT NULL
      );

      CREATE TABLE user_app_access (
        user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        app_id      INTEGER NOT NULL REFERENCES oauth_clients(id) ON DELETE CASCADE,
        role        TEXT    NOT NULL DEFAULT '',
        created_at  INTEGER NOT NULL,
        PRIMARY KEY (user_id, app_id)
      );
      CREATE INDEX idx_access_app ON user_app_access(app_id);

      CREATE TABLE oauth_codes (
        code_hash              TEXT    PRIMARY KEY,
        app_id                 INTEGER NOT NULL REFERENCES oauth_clients(id) ON DELETE CASCADE,
        user_id                INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        redirect_uri           TEXT    NOT NULL,
        scope                  TEXT    NOT NULL,
        nonce                  TEXT,
        code_challenge         TEXT,
        code_challenge_method  TEXT,
        auth_time              INTEGER NOT NULL,
        expires_at             INTEGER NOT NULL,
        consumed_at            INTEGER
      );

      CREATE TABLE signing_keys (
        kid              TEXT    PRIMARY KEY,
        alg              TEXT    NOT NULL,
        public_jwk       TEXT    NOT NULL,
        private_key_enc  TEXT    NOT NULL,
        active           INTEGER NOT NULL DEFAULT 1,
        created_at       INTEGER NOT NULL
      );
    `,
  },
  {
    version: 5,
    name: 'roles del panel y sus permisos (editables)',
    sql: `
      -- Los roles base se crean al arrancar (ensureDefaultRoles)
      CREATE TABLE roles (
        key          TEXT    PRIMARY KEY,
        name         TEXT    NOT NULL,
        description  TEXT    NOT NULL DEFAULT '',
        permissions  TEXT    NOT NULL DEFAULT '[]',
        system       INTEGER NOT NULL DEFAULT 0,
        locked       INTEGER NOT NULL DEFAULT 0,
        position     INTEGER NOT NULL DEFAULT 0,
        created_at   INTEGER NOT NULL,
        updated_at   INTEGER NOT NULL
      );
    `,
  },
  {
    version: 6,
    name: 'cierre de sesión por canal trasero (revocaciones)',
    sql: `
      -- La Cuenta bgyato avisa (back-channel logout): las sesiones de ese usuario anteriores a revoked_at dejan de valer
      CREATE TABLE session_revocations (
        sub         TEXT    PRIMARY KEY,
        revoked_at  INTEGER NOT NULL
      );
    `,
  },
];
