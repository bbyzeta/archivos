package csg.gob.mx.convocatoria.security;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.Locale;
import java.util.concurrent.ConcurrentHashMap;

import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Component;

/**
 * Freno a la fuerza bruta: tras {@value #MAX_FAILURES} intentos fallidos seguidos de un mismo usuario desde una misma
 * dirección, el inicio de sesión se bloquea {@value #LOCK_MINUTES} minutos. Un acceso correcto reinicia el contador.
 * Es en memoria (se reinicia con el servidor) y suficiente para una sola instancia.
 */
@Component
public class LoginAttemptService {

    static final int MAX_FAILURES = 5;
    static final long LOCK_MINUTES = 15;

    private record Attempts(int failures, Instant lockedUntil, Instant lastFailure) {}

    private final ConcurrentHashMap<String, Attempts> attempts = new ConcurrentHashMap<>();
    private final Clock clock;

    @Autowired
    public LoginAttemptService() {
        this(Clock.systemUTC());
    }

    LoginAttemptService(Clock clock) {
        this.clock = clock;
    }

    public boolean isBlocked(String username, String ip) {
        Attempts a = attempts.get(key(username, ip));
        return a != null && a.lockedUntil() != null && a.lockedUntil().isAfter(clock.instant());
    }

    public void recordFailure(String username, String ip) {
        Instant now = clock.instant();
        attempts.compute(key(username, ip), (k, current) -> {
            int failures = 1;
            // Los fallos antiguos (fuera de la ventana de bloqueo) no se acumulan
            if (current != null && current.lastFailure().isAfter(now.minus(Duration.ofMinutes(LOCK_MINUTES)))) {
                failures = current.failures() + 1;
            }
            Instant lockedUntil = failures >= MAX_FAILURES ? now.plus(Duration.ofMinutes(LOCK_MINUTES)) : null;
            return new Attempts(failures, lockedUntil, now);
        });
        purgeExpired(now);
    }

    public void recordSuccess(String username, String ip) {
        attempts.remove(key(username, ip));
    }

    private void purgeExpired(Instant now) {
        if (attempts.size() < 1000) return;
        Instant limit = now.minus(Duration.ofMinutes(LOCK_MINUTES));
        attempts.values().removeIf(a -> a.lastFailure().isBefore(limit));
    }

    private static String key(String username, String ip) {
        return username.trim().toLowerCase(Locale.ROOT) + "|" + ip;
    }
}
