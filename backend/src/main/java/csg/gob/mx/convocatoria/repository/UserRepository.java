package csg.gob.mx.convocatoria.repository;

import java.util.List;
import java.util.Optional;
import java.util.UUID;

import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import csg.gob.mx.convocatoria.entity.UserEntity;

public interface UserRepository extends JpaRepository<UserEntity, UUID> {
    Optional<UserEntity> findByUsername(String username);

    boolean existsByUsername(String username);

    long countByRoleAndActive(String role, boolean active);

    /** Usuarios activos cuyo usuario o nombre contiene el texto, sin distinguir mayúsculas. */
    @Query("""
            select u from UserEntity u
            where u.active = true
              and (lower(u.username) like lower(concat('%', :term, '%'))
                   or lower(u.fullName) like lower(concat('%', :term, '%')))
            order by u.fullName""")
    List<UserEntity> searchActive(@Param("term") String term, Pageable pageable);
}
