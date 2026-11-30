package csg.gob.mx.convocatoria.repository;

import java.util.List;
import java.util.Optional;
import java.util.UUID;

import org.springframework.data.jpa.repository.JpaRepository;

import csg.gob.mx.convocatoria.entity.FolderMemberEntity;

public interface FolderMemberRepository extends JpaRepository<FolderMemberEntity, UUID> {
    List<FolderMemberEntity> findByFolderIdOrderByCreatedAtAsc(UUID folderId);

    List<FolderMemberEntity> findByUserUsername(String username);

    Optional<FolderMemberEntity> findByFolderIdAndUserUsername(UUID folderId, String username);

    Optional<FolderMemberEntity> findByIdAndFolderId(UUID id, UUID folderId);

    boolean existsByFolderIdAndUserId(UUID folderId, UUID userId);
}
