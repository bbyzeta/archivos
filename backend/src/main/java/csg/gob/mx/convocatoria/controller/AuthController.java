package csg.gob.mx.convocatoria.controller;

import java.util.Map;

import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.authentication.AuthenticationManager;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.AuthenticationException;
import org.springframework.security.core.userdetails.UserDetails;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import csg.gob.mx.convocatoria.dto.LoginRequest;
import csg.gob.mx.convocatoria.dto.LoginResponse;
import csg.gob.mx.convocatoria.entity.UserEntity;
import csg.gob.mx.convocatoria.repository.UserRepository;
import csg.gob.mx.convocatoria.security.JwtProvider;
import csg.gob.mx.convocatoria.security.LoginAttemptService;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;

@RestController
@RequestMapping("/api/auth")
public class AuthController {

    private final AuthenticationManager authenticationManager;
    private final JwtProvider jwtProvider;
    private final UserRepository userRepository;
    private final LoginAttemptService loginAttempts;

    public AuthController(AuthenticationManager authenticationManager, JwtProvider jwtProvider,
            UserRepository userRepository, LoginAttemptService loginAttempts) {
        this.authenticationManager = authenticationManager;
        this.jwtProvider = jwtProvider;
        this.userRepository = userRepository;
        this.loginAttempts = loginAttempts;
    }

    @PostMapping("/login")
    public ResponseEntity<?> login(@Valid @RequestBody LoginRequest request, HttpServletRequest http) {
        String ip = http.getRemoteAddr();
        if (loginAttempts.isBlocked(request.username(), ip)) {
            return ResponseEntity.status(HttpStatus.TOO_MANY_REQUESTS)
                    .body(Map.of("message", "Demasiados intentos fallidos. Espera 15 minutos e inténtalo de nuevo."));
        }

        try {
            var authentication = authenticationManager.authenticate(
                    new UsernamePasswordAuthenticationToken(request.username(), request.password()));

            UserDetails userDetails = (UserDetails) authentication.getPrincipal();
            UserEntity user = userRepository.findByUsername(userDetails.getUsername()).orElseThrow();
            String token = jwtProvider.generateToken(userDetails);
            loginAttempts.recordSuccess(request.username(), ip);

            return ResponseEntity.ok(
                    new LoginResponse(token, user.getId(), user.getUsername(), user.getFullName(), user.getRole()));
        } catch (AuthenticationException e) {
            loginAttempts.recordFailure(request.username(), ip);
            throw e; // GlobalExceptionHandler responde 401 con el mensaje genérico
        }
    }
}
