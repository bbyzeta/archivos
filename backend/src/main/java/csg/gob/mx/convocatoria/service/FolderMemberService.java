package csg.gob.mx.convocatoria.service;

import java.util.List;
import java.util.UUID;

import org.springframework.data.domain.PageRequest;

import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

import csg.gob.mx.convocatoria.dto.FolderMemberResponse;
import csg.gob.mx.convocatoria.dto.UserSuggestionResponse;
import csg.gob.mx.convocatoria.entity.FolderEntity;
import csg.gob.mx.convocatoria.entity.FolderMemberEntity;
import csg.gob.mx.convocatoria.entity.UserEntity;
import csg.gob.mx.convocatoria.repository.FolderMemberRepository;
import csg.gob.mx.convocatoria.repository.UserRepository;

/** Gestión de invitados de una carpeta: solo el dueño invita, cambia permisos o quita; un invitado puede salirse. */
@Service
public class FolderMemberService {

    private final FolderMemberRepository memberRepository;
    private final UserRepository userRepository;
    private final FolderAccessService accessService;

    public FolderMemberService(FolderMemberRepository memberRepository, UserRepository userRepository,
            FolderAccessService accessService) {
        this.memberRepository = memberRepository;
        this.userRepository = userRepository;
        this.accessService = accessService;
    }

    @Transactional(readOnly = true)
    public List<FolderMemberResponse> list(UUID folderId, String requester) {
        accessService.require(folderId, requester, AccessLevel.OWNER);
        return memberRepository.findByFolderIdOrderByCreatedAtAsc(folderId).stream().map(this::toResponse).toList();
    }


    /** Sugerencias para invitar: usuarios activos que coinciden con el texto, sin el dueño ni quienes ya tienen acceso. */
    @Transactional(readOnly = true)
    public List<UserSuggestionResponse> searchCandidates(UUID folderId, String requester, String term) {
        FolderEntity folder = accessService.require(folderId, requester, AccessLevel.OWNER).folder();
        String text = term == null ? "" : term.trim();
        if (text.isEmpty()) return List.of();

        return userRepository.searchActive(text, PageRequest.of(0, 30)).stream()
                .filter(u -> !u.getId().equals(folder.getCreatedBy().getId()))
                .filter(u -> !memberRepository.existsByFolderIdAndUserId(folderId, u.getId()))
                .limit(8)
                .map(u -> new UserSuggestionResponse(u.getUsername(), u.getFullName()))
                .toList();
    }
    @Transactional
    public FolderMemberResponse add(UUID folderId, String requester, String username, String permission) {
        FolderEntity folder = accessService.require(folderId, requester, AccessLevel.OWNER).folder();

        UserEntity invited = userRepository.findByUsername(username.trim())
                .filter(UserEntity::isActive)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND,
                        "No existe un usuario activo con ese nombre de usuario."));
        if (invited.getId().equals(folder.getCreatedBy().getId())) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Ese usuario ya es el dueño de la carpeta.");
        }
        if (memberRepository.existsByFolderIdAndUserId(folderId, invited.getId())) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "La carpeta ya está compartida con ese usuario.");
        }

        FolderMemberEntity member = new FolderMemberEntity();
        member.setFolder(folder);
        member.setUser(invited);
        member.setPermission(permission);
        return toResponse(memberRepository.save(member));
    }

    @Transactional
    public FolderMemberResponse updatePermission(UUID folderId, UUID memberId, String requester, String permission) {
        accessService.require(folderId, requester, AccessLevel.OWNER);
        FolderMemberEntity member = find(folderId, memberId);
        member.setPermission(permission);
        return toResponse(memberRepository.save(member));
    }

    /** El dueño quita a cualquier invitado; un invitado puede quitarse a sí mismo (dejar de ver la carpeta). */
    @Transactional
    public void remove(UUID folderId, UUID memberId, String requester) {
        FolderMemberEntity member = find(folderId, memberId);
        boolean isSelf = member.getUser().getUsername().equals(requester);
        if (!isSelf) {
            accessService.require(folderId, requester, AccessLevel.OWNER);
        }
        memberRepository.delete(member);
    }

    private FolderMemberEntity find(UUID folderId, UUID memberId) {
        return memberRepository.findByIdAndFolderId(memberId, folderId)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Invitado no encontrado."));
    }

    private FolderMemberResponse toResponse(FolderMemberEntity m) {
        return new FolderMemberResponse(m.getId(), m.getUser().getId(), m.getUser().getUsername(),
                m.getUser().getFullName(), m.getPermission());
    }
}
