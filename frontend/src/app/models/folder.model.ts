export interface FolderRequest {
  name: string;
}

export interface Folder {
  id: string;
  name: string;
  publicSlug: string;
  publicUrl: string;
  createdAt: string;
  /** Color hexadecimal #RRGGBB para identificar la carpeta; null = color por defecto. */
  color: string | null;
  /** Permiso de quien consulta: OWNER (dueño), EDIT (puede modificar) o VIEW (solo ver). */
  access: FolderAccess;
  /** Nombre completo del dueño de la carpeta. */
  ownerName: string;
}

export interface FolderFile {
  id: string;
  filename: string;
  relativePath: string;
  mimeType: string;
  sizeBytes: number;
  uploadedAt: string;
  publicUrl: string;
}

/** Subcarpeta registrada explícitamente (carpetas vacías o con color). */
export interface FolderDirectory {
  path: string;
  color: string | null;
}

export interface PublicFolder {
  name: string;
  publicSlug: string;
  color: string | null;
  files: FolderFile[];
  directories: FolderDirectory[];
}

export type FolderAccess = 'OWNER' | 'EDIT' | 'VIEW';

/** Permiso que se puede conceder a un invitado. */
export type MemberPermission = 'VIEW' | 'EDIT';

/** Usuario con quien se comparte una carpeta. */
export interface FolderMember {
  id: string;
  userId: string;
  username: string;
  fullName: string;
  permission: MemberPermission;
}

/** Usuario sugerido al buscar a quién compartir una carpeta. */
export interface UserSuggestion {
  username: string;
  fullName: string;
}
