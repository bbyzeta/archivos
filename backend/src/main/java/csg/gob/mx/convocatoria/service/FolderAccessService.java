package csg.gob.mx.convocatoria.service;

import java.util.ArrayList;
import java.util.List;
import java.util.UUID;

import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

import csg.gob.mx.convocatoria.entity.FolderEntity;
import csg.gob.mx.convocatoria.entity.FolderMemberEntity;
import csg.gob.mx.convocatoria.repository.FolderMemberRepository;
import csg.gob.mx.convocatoria.repository.FolderRepository;

/** Decide qué carpetas ve cada usuario y con qué permisos: las propias (OWNER) y las compartidas (EDIT/VIEW). */
@Service
public class FolderAccessService {

    /** Carpeta, nivel de acceso del usuario y nombre del dueño (se lee dentro de la transacción: la relación es perezosa). */
    public record Accessible(FolderEntity folder, AccessLevel level, String ownerName) {}

    private final FolderRepository folderRepository;
    private final FolderMemberRepository memberRepository;

    public FolderAccessService(FolderRepository folderRepository, FolderMemberRepository memberRepository) {
        this.folderRepository = folderRepository;
        this.memberRepository = memberRepository;
    }

    /** Carpetas propias y compartidas con el usuario, de la más reciente a la más antigua. */
    @Transactional(readOnly = true)
    public List<Accessible> accessibleTo(String username) {
        List<Accessible> result = new ArrayList<>();
        folderRepository.findByCreatedByUsername(username)
                .forEach(f -> result.add(new Accessible(f, AccessLevel.OWNER, f.getCreatedBy().getFullName())));
        memberRepository.findByUserUsername(username)
                .forEach(m -> result.add(new Accessible(m.getFolder(), levelOf(m), m.getFolder().getCreatedBy().getFullName())));
        result.sort((a, b) -> b.folder().getCreatedAt().compareTo(a.folder().getCreatedAt()));
        return result;
    }

    /**
     * Exige que el usuario tenga al menos el nivel indicado. Si no ve la carpeta responde 404 (no revela que existe);
     * si la ve pero le falta permiso, 403.
     */
    @Transactional(readOnly = true)
    public Accessible require(UUID folderId, String username, AccessLevel needed) {
        FolderEntity folder = folderRepository.findById(folderId)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Carpeta no encontrada."));

        AccessLevel level;
        if (folder.getCreatedBy().getUsername().equals(username)) {
            level = AccessLevel.OWNER;
        } else {
            level = memberRepository.findByFolderIdAndUserUsername(folderId, username)
                    .map(FolderAccessService::levelOf)
                    .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Carpeta no encontrada."));
        }
        if (!level.allows(needed)) {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "No tienes permiso para esta acción en la carpeta.");
        }
        return new Accessible(folder, level, folder.getCreatedBy().getFullName());
    }

    private static AccessLevel levelOf(FolderMemberEntity member) {
        return "EDIT".equals(member.getPermission()) ? AccessLevel.EDIT : AccessLevel.VIEW;
    }
}
