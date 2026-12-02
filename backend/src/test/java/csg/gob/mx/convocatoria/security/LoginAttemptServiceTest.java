package csg.gob.mx.convocatoria.security;

import static org.assertj.core.api.Assertions.assertThat;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneOffset;

import org.junit.jupiter.api.Test;

class LoginAttemptServiceTest {

    /** Reloj manual para avanzar el tiempo sin esperar. */
    private static class MutableClock extends Clock {
        Instant now = Instant.parse("2026-01-01T00:00:00Z");
        @Override public java.time.ZoneId getZone() { return ZoneOffset.UTC; }
        @Override public Clock withZone(java.time.ZoneId zone) { return this; }
        @Override public Instant instant() { return now; }
    }

    private final MutableClock clock = new MutableClock();
    private final LoginAttemptService service = new LoginAttemptService(clock);

    private void fail(int times, String user, String ip) {
        for (int i = 0; i < times; i++) service.recordFailure(user, ip);
    }

    @Test
    void bloqueaTrasLosFallosMaximosYSoloEseUsuarioEIp() {
        fail(4, "ana", "1.1.1.1");
        assertThat(service.isBlocked("ana", "1.1.1.1")).isFalse();

        service.recordFailure("ana", "1.1.1.1");

        assertThat(service.isBlocked("ana", "1.1.1.1")).isTrue();
        assertThat(service.isBlocked("ANA ", "1.1.1.1")).isTrue();
        assertThat(service.isBlocked("ana", "2.2.2.2")).isFalse();
        assertThat(service.isBlocked("luis", "1.1.1.1")).isFalse();
    }

    @Test
    void elBloqueoExpiraConElTiempo() {
        fail(5, "ana", "1.1.1.1");
        clock.now = clock.now.plus(Duration.ofMinutes(16));

        assertThat(service.isBlocked("ana", "1.1.1.1")).isFalse();
    }

    @Test
    void unAccesoCorrectoReiniciaElContador() {
        fail(4, "ana", "1.1.1.1");
        service.recordSuccess("ana", "1.1.1.1");
        fail(4, "ana", "1.1.1.1");

        assertThat(service.isBlocked("ana", "1.1.1.1")).isFalse();
    }

    @Test
    void losFallosAntiguosNoSeAcumulan() {
        fail(4, "ana", "1.1.1.1");
        clock.now = clock.now.plus(Duration.ofMinutes(20));
        fail(1, "ana", "1.1.1.1");

        assertThat(service.isBlocked("ana", "1.1.1.1")).isFalse();
    }
}
