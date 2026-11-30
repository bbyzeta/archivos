-- Carpetas compartidas: el dueño (folders.created_by) invita a otros usuarios con permiso de solo lectura o edición
CREATE TABLE folder_members (
    id         CHAR(36)    NOT NULL,
    folder_id  CHAR(36)    NOT NULL,
    user_id    CHAR(36)    NOT NULL,
    permission VARCHAR(10) NOT NULL,
    created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
    PRIMARY KEY (id),
    CONSTRAINT uq_folder_members UNIQUE (folder_id, user_id),
    CONSTRAINT fk_folder_members_folder FOREIGN KEY (folder_id) REFERENCES folders (id) ON DELETE CASCADE,
    CONSTRAINT fk_folder_members_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE INDEX idx_folder_members_user ON folder_members (user_id);
