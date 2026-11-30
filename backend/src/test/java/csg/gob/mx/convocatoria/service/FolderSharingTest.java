package csg.gob.mx.convocatoria.service;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.time.LocalDateTime;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;

import csg.gob.mx.convocatoria.entity.FolderEntity;
import csg.gob.mx.convocatoria.entity.FolderMemberEntity;
import csg.gob.mx.convocatoria.entity.UserEntity;
import csg.gob.mx.convocatoria.repository.FolderMemberRepository;
import csg.gob.mx.convocatoria.repository.FolderRepository;
import csg.gob.mx.convocatoria.repository.UserRepository;

/** Cada usuario tiene su espacio; solo ve lo propio y lo que el dueño comparte, con el permiso concedido. */
class FolderSharingTest {

    private FolderRepository folderRepository;
    private FolderMemberRepository memberRepository;
    private UserRepository userRepository;
    private FolderAccessService access;
    private FolderMemberService members;

    private UserEntity ana;
    private UserEntity luis;
    private FolderEntity folder;

    @BeforeEach
    void setUp() {
        folderRepository = mock(FolderRepository.class);
        memberRepository = mock(FolderMemberRepository.class);
        userRepository = mock(UserRepository.class);
        access = new FolderAccessService(folderRepository, memberRepository);
        members = new FolderMemberService(memberRepository, userRepository, access);

        ana = user("ana");
        luis = user("luis");
        folder = new FolderEntity();
        folder.setId(UUID.randomUUID());
        folder.setName("De Ana");
        folder.setCreatedBy(ana);
        folder.setCreatedAt(LocalDateTime.now());
        when(folderRepository.findById(folder.getId())).thenReturn(Optional.of(folder));
        when(memberRepository.findByFolderIdAndUserUsername(any(), any())).thenReturn(Optional.empty());
        when(memberRepository.save(any(FolderMemberEntity.class))).thenAnswer(inv -> {
            FolderMemberEntity m = inv.getArgument(0);
            if (m.getId() == null) m.setId(UUID.randomUUID());
            return m;
        });
    }

    private UserEntity user(String username) {
        UserEntity u = new UserEntity();
        u.setId(UUID.randomUUID());
        u.setUsername(username);
        u.setFullName(username.toUpperCase());
        u.setActive(true);
        return u;
    }

    private FolderMemberEntity membership(UserEntity who, String permission) {
        FolderMemberEntity m = new FolderMemberEntity();
        m.setId(UUID.randomUUID());
        m.setFolder(folder);
        m.setUser(who);
        m.setPermission(permission);
        when(memberRepository.findByFolderIdAndUserUsername(folder.getId(), who.getUsername())).thenReturn(Optional.of(m));
        return m;
    }

    private void assertStatus(Runnable action, HttpStatus expected) {
        assertThatThrownBy(action::run)
                .isInstanceOfSatisfying(ResponseStatusException.class, e -> assertThat(e.getStatusCode()).isEqualTo(expected));
    }

    @Test
    void elDuenoTieneAccesoTotal() {
        assertThat(access.require(folder.getId(), "ana", AccessLevel.OWNER).level()).isEqualTo(AccessLevel.OWNER);
    }

    @Test
    void unUsuarioAjenoNoVeLaCarpetaYRecibe404() {
        assertStatus(() -> access.require(folder.getId(), "luis", AccessLevel.VIEW), HttpStatus.NOT_FOUND);
    }

    @Test
    void unInvitadoDeSoloLecturaNoPuedeEditar() {
        membership(luis, "VIEW");

        assertThat(access.require(folder.getId(), "luis", AccessLevel.VIEW).level()).isEqualTo(AccessLevel.VIEW);
        assertStatus(() -> access.require(folder.getId(), "luis", AccessLevel.EDIT), HttpStatus.FORBIDDEN);
    }

    @Test
    void unInvitadoEditorPuedeEditarPeroNoAdministrar() {
        membership(luis, "EDIT");

        assertThat(access.require(folder.getId(), "luis", AccessLevel.EDIT).level()).isEqualTo(AccessLevel.EDIT);
        assertStatus(() -> access.require(folder.getId(), "luis", AccessLevel.OWNER), HttpStatus.FORBIDDEN);
    }

    @Test
    void laListaIncluyeLasPropiasYLasCompartidas() {
        FolderEntity shared = new FolderEntity();
        shared.setId(UUID.randomUUID());
        shared.setCreatedBy(ana);
        shared.setCreatedAt(LocalDateTime.now().minusDays(1));
        FolderMemberEntity m = new FolderMemberEntity();
        m.setFolder(shared);
        m.setUser(luis);
        m.setPermission("VIEW");
        when(folderRepository.findByCreatedByUsername("luis")).thenReturn(List.of());
        when(memberRepository.findByUserUsername("luis")).thenReturn(List.of(m));

        var result = access.accessibleTo("luis");

        assertThat(result).hasSize(1);
        assertThat(result.get(0).level()).isEqualTo(AccessLevel.VIEW);
    }

    @Test
    void soloElDuenoPuedeInvitar() {
        membership(luis, "EDIT");

        assertStatus(() -> members.add(folder.getId(), "luis", "otro", "VIEW"), HttpStatus.FORBIDDEN);
        verify(memberRepository, never()).save(any());
    }

    @Test
    void invitaPorNombreDeUsuario() {
        when(userRepository.findByUsername("luis")).thenReturn(Optional.of(luis));

        var response = members.add(folder.getId(), "ana", " luis ", "EDIT");

        assertThat(response.username()).isEqualTo("luis");
        assertThat(response.permission()).isEqualTo("EDIT");
    }

    @Test
    void noInvitaAUsuariosInexistentesInactivosNiAlDueno() {
        when(userRepository.findByUsername("nadie")).thenReturn(Optional.empty());
        luis.setActive(false);
        when(userRepository.findByUsername("luis")).thenReturn(Optional.of(luis));
        when(userRepository.findByUsername("ana")).thenReturn(Optional.of(ana));

        assertStatus(() -> members.add(folder.getId(), "ana", "nadie", "VIEW"), HttpStatus.NOT_FOUND);
        assertStatus(() -> members.add(folder.getId(), "ana", "luis", "VIEW"), HttpStatus.NOT_FOUND);
        assertStatus(() -> members.add(folder.getId(), "ana", "ana", "VIEW"), HttpStatus.BAD_REQUEST);
    }

    @Test
    void noInvitaDosVecesAlMismoUsuario() {
        when(userRepository.findByUsername("luis")).thenReturn(Optional.of(luis));
        when(memberRepository.existsByFolderIdAndUserId(folder.getId(), luis.getId())).thenReturn(true);

        assertStatus(() -> members.add(folder.getId(), "ana", "luis", "VIEW"), HttpStatus.CONFLICT);
    }

    @Test
    void elDuenoCambiaElPermisoYQuitaInvitados() {
        FolderMemberEntity m = membership(luis, "VIEW");
        when(memberRepository.findByIdAndFolderId(m.getId(), folder.getId())).thenReturn(Optional.of(m));

        assertThat(members.updatePermission(folder.getId(), m.getId(), "ana", "EDIT").permission()).isEqualTo("EDIT");

        members.remove(folder.getId(), m.getId(), "ana");
        verify(memberRepository).delete(m);
    }

    @Test
    void unInvitadoPuedeSalirsePeroNoQuitarAOtros() {
        FolderMemberEntity mine = membership(luis, "VIEW");
        UserEntity marta = user("marta");
        FolderMemberEntity other = new FolderMemberEntity();
        other.setId(UUID.randomUUID());
        other.setFolder(folder);
        other.setUser(marta);
        other.setPermission("VIEW");
        when(memberRepository.findByIdAndFolderId(mine.getId(), folder.getId())).thenReturn(Optional.of(mine));
        when(memberRepository.findByIdAndFolderId(other.getId(), folder.getId())).thenReturn(Optional.of(other));

        assertStatus(() -> members.remove(folder.getId(), other.getId(), "luis"), HttpStatus.FORBIDDEN);
        verify(memberRepository, never()).delete(other);

        members.remove(folder.getId(), mine.getId(), "luis");
        verify(memberRepository).delete(mine);
    }

    @Test
    void laBusquedaSugiereUsuariosSinElDuenoNiLosYaInvitados() {
        UserEntity marta = user("marta");
        UserEntity pedro = user("pedro");
        when(userRepository.searchActive(any(), any())).thenReturn(List.of(ana, luis, marta, pedro));
        when(memberRepository.existsByFolderIdAndUserId(folder.getId(), luis.getId())).thenReturn(true);

        var result = members.searchCandidates(folder.getId(), "ana", " ar ");

        assertThat(result).extracting("username").containsExactly("marta", "pedro");
    }

    @Test
    void laBusquedaVaciaNoConsultaYSoloElDuenoPuedeBuscar() {
        assertThat(members.searchCandidates(folder.getId(), "ana", "  ")).isEmpty();
        verify(userRepository, never()).searchActive(any(), any());

        membership(luis, "EDIT");
        assertStatus(() -> members.searchCandidates(folder.getId(), "luis", "a"), HttpStatus.FORBIDDEN);
    }
}
