package csg.gob.mx.convocatoria.config;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.InitializingBean;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.core.env.Environment;
import org.springframework.core.env.Profiles;
import org.springframework.stereotype.Component;

/**
 * Evita arrancar en producción con los valores de desarrollo. Con el perfil {@code prod}
 * (SPRING_PROFILES_ACTIVE=prod) exige un JWT_SECRET propio y una contraseña de base de datos;
 * en cualquier otro perfil solo advierte en el log.
 */
@Component
public class StartupSafetyCheck implements InitializingBean {

    /** Secreto de desarrollo incluido en application.yaml; es público y no debe usarse en producción. */
    static final String DEV_JWT_SECRET = "ZGV2LW9ubHktc2VjcmV0LWNoYW5nZS1tZS0wMTIzNDU2Nzg5YWJjZGVm";

    private static final Logger log = LoggerFactory.getLogger(StartupSafetyCheck.class);

    private final Environment environment;
    private final String jwtSecret;
    private final String dbPassword;

    public StartupSafetyCheck(Environment environment,
            @Value("${security.jwt.secret-key}") String jwtSecret,
            @Value("${spring.datasource.password:}") String dbPassword) {
        this.environment = environment;
        this.jwtSecret = jwtSecret;
        this.dbPassword = dbPassword;
    }

    @Override
    public void afterPropertiesSet() {
        boolean prod = environment.acceptsProfiles(Profiles.of("prod"));
        boolean devSecret = DEV_JWT_SECRET.equals(jwtSecret);
        boolean noDbPassword = dbPassword == null || dbPassword.isBlank();

        if (prod && devSecret) {
            throw new IllegalStateException("Producción: define JWT_SECRET (no se permite el secreto de desarrollo).");
        }
        if (prod && noDbPassword) {
            throw new IllegalStateException("Producción: define DB_USERNAME y DB_PASSWORD (no se permite la base sin contraseña).");
        }
        if (devSecret) log.warn("Se usa el JWT_SECRET de desarrollo: define JWT_SECRET en cualquier entorno real.");
        if (noDbPassword) log.warn("La base de datos no tiene contraseña configurada (DB_PASSWORD).");
    }
}
