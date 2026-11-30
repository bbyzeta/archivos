package csg.gob.mx.convocatoria.controller;

import java.util.List;
import java.util.UUID;

import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.multipart.MultipartFile;

import csg.gob.mx.convocatoria.dto.AddFolderMemberRequest;
import csg.gob.mx.convocatoria.dto.ColorRequest;
import csg.gob.mx.convocatoria.dto.FolderMemberResponse;
import csg.gob.mx.convocatoria.dto.UpdateFolderMemberRequest;
import csg.gob.mx.convocatoria.dto.UserSuggestionResponse;
import csg.gob.mx.convocatoria.dto.DirectoryColorRequest;
import csg.gob.mx.convocatoria.dto.DirectoryRequest;
import csg.gob.mx.convocatoria.dto.DirectoryResponse;
import csg.gob.mx.convocatoria.dto.FolderFileResponse;
import csg.gob.mx.convocatoria.dto.FolderRequest;
import csg.gob.mx.convocatoria.dto.FolderResponse;
import csg.gob.mx.convocatoria.dto.RenameDirectoryRequest;
import csg.gob.mx.convocatoria.service.AccessLevel;
import csg.gob.mx.convocatoria.service.FolderAccessService;
import csg.gob.mx.convocatoria.service.FolderDirectoryService;
import csg.gob.mx.convocatoria.service.FolderMemberService;
import csg.gob.mx.convocatoria.service.FolderFileService;
import csg.gob.mx.convocatoria.service.FolderService;
import jakarta.validation.Valid;

@RestController
@RequestMapping("/api/admin/folders")
public class AdminFolderController {

    private final FolderService folderService;
    private final FolderFileService folderFileService;
    private final FolderDirectoryService folderDirectoryService;
    private final FolderAccessService accessService;
    private final FolderMemberService memberService;

    public AdminFolderController(FolderService folderService, FolderFileService folderFileService,
            FolderDirectoryService folderDirectoryService, FolderAccessService accessService,
            FolderMemberService memberService) {
        this.accessService = accessService;
        this.memberService = memberService;
        this.folderService = folderService;
        this.folderFileService = folderFileService;
        this.folderDirectoryService = folderDirectoryService;
    }

    /** Solo las carpetas propias y las que otros usuarios han compartido con quien consulta. */
    @GetMapping
    public List<FolderResponse> list(Authentication auth) {
        return accessService.accessibleTo(auth.getName()).stream()
                .map(a -> folderService.toResponse(a.folder(), a.level(), a.ownerName()))
                .toList();
    }

    @GetMapping("/{id}")
    public FolderResponse get(@PathVariable UUID id, Authentication auth) {
        var access = accessService.require(id, auth.getName(), AccessLevel.VIEW);
        return folderService.toResponse(access.folder(), access.level(), access.ownerName());
    }

    @PostMapping
    @ResponseStatus(HttpStatus.CREATED)
    public FolderResponse create(@Valid @RequestBody FolderRequest request, Authentication authentication) {
        return folderService.create(request, authentication.getName());
    }

    @PutMapping("/{id}")
    public FolderResponse rename(@PathVariable UUID id, @Valid @RequestBody FolderRequest request, Authentication auth) {
        accessService.require(id, auth.getName(), AccessLevel.OWNER);
        return folderService.rename(id, request);
    }

    @PatchMapping("/{id}/color")
    public FolderResponse setColor(@PathVariable UUID id, @Valid @RequestBody ColorRequest request, Authentication auth) {
        accessService.require(id, auth.getName(), AccessLevel.OWNER);
        return folderService.setColor(id, request.color());
    }

    @DeleteMapping("/{id}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void delete(@PathVariable UUID id, Authentication auth) {
        accessService.require(id, auth.getName(), AccessLevel.OWNER);
        folderService.delete(id);
    }

    @GetMapping("/{id}/files")
    public List<FolderFileResponse> listFiles(@PathVariable UUID id, Authentication auth) {
        accessService.require(id, auth.getName(), AccessLevel.VIEW);
        return folderFileService.list(id);
    }

    @PostMapping(path = "/{id}/files", consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    @ResponseStatus(HttpStatus.CREATED)
    public FolderFileResponse upload(@PathVariable UUID id, @RequestParam("file") MultipartFile file,
            @RequestParam(value = "relativePath", required = false) String relativePath, Authentication auth) {
        accessService.require(id, auth.getName(), AccessLevel.EDIT);
        return folderFileService.upload(id, file, relativePath);
    }

    @GetMapping("/{id}/directories")
    public List<DirectoryResponse> listDirectories(@PathVariable UUID id, Authentication auth) {
        accessService.require(id, auth.getName(), AccessLevel.VIEW);
        return folderDirectoryService.list(id);
    }

    @PostMapping("/{id}/directories")
    @ResponseStatus(HttpStatus.CREATED)
    public DirectoryRequest createDirectory(@PathVariable UUID id, @Valid @RequestBody DirectoryRequest request,
            Authentication auth) {
        accessService.require(id, auth.getName(), AccessLevel.EDIT);
        return new DirectoryRequest(folderDirectoryService.create(id, request.path()));
    }

    @PutMapping("/{id}/directories")
    public DirectoryRequest renameDirectory(@PathVariable UUID id, @Valid @RequestBody RenameDirectoryRequest request,
            Authentication auth) {
        accessService.require(id, auth.getName(), AccessLevel.EDIT);
        return new DirectoryRequest(folderDirectoryService.rename(id, request.path(), request.name()));
    }

    @PutMapping("/{id}/directories/color")
    public DirectoryResponse setDirectoryColor(@PathVariable UUID id, @Valid @RequestBody DirectoryColorRequest request,
            Authentication auth) {
        accessService.require(id, auth.getName(), AccessLevel.EDIT);
        return folderDirectoryService.setColor(id, request.path(), request.color());
    }

    @DeleteMapping("/{id}/directories")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void deleteDirectory(@PathVariable UUID id, @RequestParam("path") String path,
            @RequestParam(value = "recursive", defaultValue = "false") boolean recursive, Authentication auth) {
        accessService.require(id, auth.getName(), AccessLevel.EDIT);
        folderDirectoryService.delete(id, path, recursive);
    }

    @DeleteMapping("/{id}/files/{fileId}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void deleteFile(@PathVariable UUID id, @PathVariable UUID fileId, Authentication auth) {
        accessService.require(id, auth.getName(), AccessLevel.EDIT);
        folderFileService.delete(id, fileId);
    }

    // ---------- Invitados (compartir la carpeta) ----------

    @GetMapping("/{id}/members")
    public List<FolderMemberResponse> listMembers(@PathVariable UUID id, Authentication auth) {
        return memberService.list(id, auth.getName());
    }


    /** Búsqueda de usuarios a quienes invitar (solo el dueño). */
    @GetMapping("/{id}/members/candidates")
    public List<UserSuggestionResponse> searchCandidates(@PathVariable UUID id, @RequestParam("q") String query,
            Authentication auth) {
        return memberService.searchCandidates(id, auth.getName(), query);
    }
    @PostMapping("/{id}/members")
    @ResponseStatus(HttpStatus.CREATED)
    public FolderMemberResponse addMember(@PathVariable UUID id, @Valid @RequestBody AddFolderMemberRequest request,
            Authentication auth) {
        return memberService.add(id, auth.getName(), request.username(), request.permission());
    }

    @PatchMapping("/{id}/members/{memberId}")
    public FolderMemberResponse updateMember(@PathVariable UUID id, @PathVariable UUID memberId,
            @Valid @RequestBody UpdateFolderMemberRequest request, Authentication auth) {
        return memberService.updatePermission(id, memberId, auth.getName(), request.permission());
    }

    @DeleteMapping("/{id}/members/{memberId}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void removeMember(@PathVariable UUID id, @PathVariable UUID memberId, Authentication auth) {
        memberService.remove(id, memberId, auth.getName());
    }
}
