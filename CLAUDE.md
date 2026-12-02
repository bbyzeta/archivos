# Gestor de Archivos Web — Arquitectura

## Stack
- **Backend:** Java 21, Spring Boot 3.x. Capas: Controller, Service, Repository, Entity, DTOs como Java Records. Spring Security + JWT (jjwt).
- **Base de datos:** MySQL con Flyway (`src/main/resources/db/migration`). `spring.jpa.hibernate.ddl-auto=validate`; el esquema solo cambia vía migraciones.
- **Frontend:** Angular 21. SIEMPRE Standalone Components, Signals (`signal`, `computed`, `input`, `output`), control flow moderno (`@if`, `@for`, `@switch`) e inyección con `inject()`. Prohibido NgModules y suscripciones manuales de RxJS innecesarias.
- **Idioma:** clases, métodos, variables, tablas y endpoints en inglés; textos visibles al usuario y comentarios explicativos en español.
- **Contratos:** mantener sincronizados los DTOs Java con las interfaces TypeScript de Angular.

## Configuración (variables de entorno del backend)
| Variable | Por defecto (dev) | Uso |
|---|---|---|
| `DB_URL` | `jdbc:mysql://localhost:3306/archivos_db?createDatabaseIfNotExist=true` | Base de datos `archivos_db` |
| `DB_USERNAME` / `DB_PASSWORD` | `root` / vacío | Credenciales MySQL |
| `JWT_SECRET` | valor de desarrollo | Base64 de ≥32 bytes; obligatorio en producción |
| `JWT_EXPIRATION_MS` | `86400000` | Vigencia del token |
| `ADMIN_USERNAME` / `ADMIN_PASSWORD` | `admin` / vacío | Admin inicial (solo si `users` está vacía; sin password no se crea) |
| `APP_BASE_URL` | `http://localhost:8081` | Base de las URLs públicas |
| `STORAGE_BASE_PATH` | `./uploads` | Ruta base en disco |
| `CORS_ALLOWED_ORIGINS` | `http://localhost:4200` | Orígenes permitidos (separados por coma) |
| `SERVER_PORT` | `8081` | Puerto |
| `SPRING_PROFILES_ACTIVE` | vacío | En producción usar `prod`: la app no arranca con el `JWT_SECRET` de desarrollo ni sin `DB_PASSWORD` (`StartupSafetyCheck`) |
| `FORWARD_HEADERS_STRATEGY` | `none` | Con Nginx delante usar `native` para que el límite de intentos de login vea la IP real |

## Modelo de datos
1. `users`: `id` (UUID PK), `username` (UNIQUE), `password_hash`, `full_name`, `role`, `active`, `created_at`.
2. `folders`: `id` (UUID PK), `public_slug` (UNIQUE), `name`, `disk_path` (bajo la ruta base configurable `app.storage.base-path`, p. ej. `/var/data/uploads`, o ruta local en dev), `created_by` (FK a `users`), `created_at`.
3. `folder_files`: `id` (UUID PK), `folder_id` (FK a `folders`, ON DELETE CASCADE), `filename`, `relative_path`, `mime_type`, `size_bytes`, `uploaded_at`. Índice por `folder_id` y restricción UNIQUE (`folder_id`, `relative_path`, `filename`).
4. `folder_members` (V5): `folder_id` (FK CASCADE), `user_id` (FK CASCADE), `permission` (`VIEW`/`EDIT`), UNIQUE (`folder_id`, `user_id`). **Cada usuario tiene su propio espacio**: solo ve las carpetas que creó (`created_by`, nivel OWNER) y las que el dueño le comparte. Niveles: VIEW (ver/descargar), EDIT (+ subir, crear/renombrar/borrar archivos y subcarpetas, colores de subcarpetas), OWNER (+ renombrar/borrar/colorear la carpeta raíz y gestionar invitados). El rol `ADMIN` solo gestiona usuarios; no ve carpetas ajenas. Sin acceso responde 404; con acceso insuficiente, 403 (`FolderAccessService`).

## Contrato de endpoints (backend)
**Públicos (`permitAll`)**
- `POST /api/auth/login`
- `GET /api/public/{slug}` — listado público de la carpeta.
- `GET /api/public/{slug}/file/**` — descarga/streaming vía `FileSystemResource` con el `Content-Type` real.

**Privados (JWT Bearer, `/api/admin/**`)**
- `GET /api/admin/folders`
- `POST /api/admin/folders`
- `GET /api/admin/folders/{id}`
- `POST /api/admin/folders/{id}/files` — `MultipartFile` + `relativePath`, sanitizado contra Path Traversal con `Path.normalize()` (el resultado debe seguir dentro del `disk_path` de la carpeta).
- `GET|POST /api/admin/folders/{id}/members`, `PATCH|DELETE /api/admin/folders/{id}/members/{memberId}` — compartir por nombre de usuario (`{username, permission}`); solo el dueño; un invitado puede quitarse a sí mismo. `FolderResponse` incluye `access` y `ownerName`.

Las URLs públicas se arman dinámicamente con la variable de entorno `APP_BASE_URL` (IP o dominio). Secretos (BD, JWT) también por variables de entorno.

## Rutas frontend (Angular 21)
- `/login` — pública. Tras iniciar sesión redirige a `/home`.
- `/home` — `authGuard`. Cuadrícula/listado de carpetas + modal "Nueva Carpeta".
- `/folders/:id` — `authGuard`. Cola de subida Drag & Drop con 3 archivos concurrentes en paralelo + tabla de archivos con link público y botón "Copiar link".
- `/local` — `authGuard`. Espacio local: explorador de una o varias carpetas del dispositivo vinculadas (`?space=<id>&path=`) con la File System Access API (Chrome/Edge, HTTPS o localhost). Solo frontend (`LocalSpaceService`): crear, subir, renombrar y eliminar se aplican directamente en el disco; los vínculos se guardan en IndexedDB por usuario y el navegador pide confirmar el permiso al reabrir el sitio. Los archivos nunca pasan por el servidor.
- Navbar con botón "Cerrar sesión". Interceptor HTTP que añade el Bearer y hace auto-logout ante respuestas `401`.

## Reglas de consistencia
- **Seguir la estructura existente:** el código nuevo (Spring Boot y Angular) respeta la organización de carpetas, la arquitectura en capas, las convenciones de nombres y el estilo ya establecidos.
- **No romper lo funcional:** no modificar migraciones Flyway ya existentes (los cambios de esquema van en migraciones nuevas `V2__...`), la configuración de BD (`archivos_db`), la autenticación JWT ni los flujos probados (`/login` y `/home`).
- **Alcance controlado:** limitar los cambios al módulo o tarea solicitada y reutilizar servicios, modelos, estilos y endpoints existentes antes de crear nuevas abstracciones.

## Seguridad
- Login con freno a la fuerza bruta: 5 fallos seguidos por usuario+IP bloquean 15 min (429, `LoginAttemptService`, en memoria).
- Descargas públicas: nunca se muestran en línea los SVG; todo lo mostrado en línea lleva `nosniff` y `Content-Security-Policy: sandbox` (salvo PDF). Un tipo MIME inválido se sirve como `application/octet-stream`.
- El frontend no previsualiza SVG (públicos ni locales).
