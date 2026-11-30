package csg.gob.mx.convocatoria.dto;

import java.util.UUID;

public record FolderMemberResponse(UUID id, UUID userId, String username, String fullName, String permission) {}
