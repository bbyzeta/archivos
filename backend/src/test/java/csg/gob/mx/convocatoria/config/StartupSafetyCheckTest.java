package csg.gob.mx.convocatoria.config;

import static org.assertj.core.api.Assertions.assertThatCode;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import org.junit.jupiter.api.Test;
import org.springframework.mock.env.MockEnvironment;

class StartupSafetyCheckTest {

    private static final String REAL_SECRET = "c2VjcmV0by1yZWFsLXBhcmEtcHJvZHVjY2lvbi0xMjM0NTY3ODkwYWJj";

    private StartupSafetyCheck check(boolean prod, String secret, String dbPassword) {
        MockEnvironment env = new MockEnvironment();
        if (prod) env.setActiveProfiles("prod");
        return new StartupSafetyCheck(env, secret, dbPassword);
    }

    @Test
    void enProduccionRechazaElSecretoDeDesarrollo() {
        assertThatThrownBy(() -> check(true, StartupSafetyCheck.DEV_JWT_SECRET, "clave").afterPropertiesSet())
                .isInstanceOf(IllegalStateException.class).hasMessageContaining("JWT_SECRET");
    }

    @Test
    void enProduccionExigeContrasenaDeBaseDeDatos() {
        assertThatThrownBy(() -> check(true, REAL_SECRET, "").afterPropertiesSet())
                .isInstanceOf(IllegalStateException.class).hasMessageContaining("DB_PASSWORD");
    }

    @Test
    void enProduccionConValoresPropiosArranca() {
        assertThatCode(() -> check(true, REAL_SECRET, "clave").afterPropertiesSet()).doesNotThrowAnyException();
    }

    @Test
    void enDesarrolloSoloAdvierte() {
        assertThatCode(() -> check(false, StartupSafetyCheck.DEV_JWT_SECRET, "").afterPropertiesSet()).doesNotThrowAnyException();
    }
}
