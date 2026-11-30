package csg.gob.mx.convocatoria.dto;

import java.time.LocalDateTime;
import java.util.UUID;

/** {@code access}: OWNER, EDIT o VIEW según el usuario que consulta; {@code ownerName}: nombre del dueño. */
public record FolderResponse(UUID id, String name, String publicSlug, String publicUrl, LocalDateTime createdAt,
        String color, String access, String ownerName) {}
