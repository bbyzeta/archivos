package csg.gob.mx.convocatoria.dto;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Pattern;

public record AddFolderMemberRequest(
        @NotBlank String username,
        @NotBlank @Pattern(regexp = "^(VIEW|EDIT)$") String permission) {}
