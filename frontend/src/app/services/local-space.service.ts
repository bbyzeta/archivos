import { Injectable, inject, signal } from '@angular/core';
import { AuthService } from './auth.service';

/*
 * Espacios locales: carpetas del dispositivo del usuario, vinculadas mediante la File System Access API
 * (Chrome, Edge y derivados, en HTTPS o localhost). Se pueden vincular varias a la vez. Todo lo que se haga
 * en ellas (crear, subir, renombrar, eliminar) se aplica directamente sobre el disco; el servidor nunca recibe
 * estos archivos.
 */

/** Tipos mínimos de la API (no están en todas las versiones de lib.dom). */
export interface LocalFileHandle {
  kind: 'file';
  name: string;
  getFile(): Promise<File>;
  createWritable(): Promise<{ write(data: Blob): Promise<void>; close(): Promise<void> }>;
}

export interface LocalDirHandle {
  kind: 'directory';
  name: string;
  values(): AsyncIterable<LocalFileHandle | LocalDirHandle>;
  getDirectoryHandle(name: string, options?: { create?: boolean }): Promise<LocalDirHandle>;
  getFileHandle(name: string, options?: { create?: boolean }): Promise<LocalFileHandle>;
  removeEntry(name: string, options?: { recursive?: boolean }): Promise<void>;
  isSameEntry?(other: LocalDirHandle): Promise<boolean>;
  queryPermission?(descriptor: { mode: 'readwrite' }): Promise<'granted' | 'denied' | 'prompt'>;
  requestPermission?(descriptor: { mode: 'readwrite' }): Promise<'granted' | 'denied' | 'prompt'>;
}

export interface LocalEntry {
  name: string;
  kind: 'file' | 'directory';
  /** Solo archivos. */
  size: number;
  mimeType: string;
  /** Marca de tiempo (ms) de la última modificación; 0 en carpetas. */
  lastModified: number;
}

/** Estado de un espacio: con permiso pendiente (hay que confirmar tras recargar) o listo para usarse. */
export type LocalStatus = 'needs-permission' | 'ready';

/** Carpeta del dispositivo vinculada. */
export interface LocalSpace {
  id: string;
  name: string;
  status: LocalStatus;
}

/** Mismo criterio de nombres válidos que las carpetas del servidor. */
const NAME_PATTERN = /^(?!\.{1,2}$)[^\\/:*?"<>|\u0000-\u001f]+$/;

const DB_NAME = 'gestor-archivos';
const STORE = 'local-space';

/** Registro persistido de cada vínculo. */
interface StoredSpace {
  id: string;
  handle: LocalDirHandle;
}

export class LocalSpaceError extends Error {}

@Injectable({ providedIn: 'root' })
export class LocalSpaceService {
  private readonly auth = inject(AuthService);

  private handles = new Map<string, LocalDirHandle>();
  private restoring: Promise<void> | null = null;
  /** Espacios vinculados por el usuario actual. */
  readonly spaces = signal<LocalSpace[]>([]);
  /** `showDirectoryPicker` no existe en Firefox/Safari ni en contextos no seguros. */
  readonly supported = typeof window !== 'undefined' && 'showDirectoryPicker' in window;

  // ---------- vínculo con carpetas del dispositivo ----------

  /**
   * Recupera las carpetas vinculadas anteriormente (el navegador las guarda por usuario) y revisa su permiso.
   * Si ya hay una restauración en curso (p. ej. la de /home mientras se abre /local) se reutiliza, para que dos
   * restauraciones simultáneas no se pisen entre sí.
   */
  restore(): Promise<void> {
    if (!this.supported) return Promise.resolve();
    this.restoring ??= this.doRestore().finally(() => { this.restoring = null; });
    return this.restoring;
  }

  private async doRestore(): Promise<void> {
    const { items, legacy } = await this.readStored();
    const handles = new Map<string, LocalDirHandle>();
    const spaces: LocalSpace[] = [];
    for (const { id, handle } of items) {
      handles.set(id, handle);
      spaces.push({ id, name: handle.name, status: await this.hasPermission(handle) ? 'ready' : 'needs-permission' });
    }
    // Se publica todo de una vez: nunca hay un momento en que un espacio aparezca sin su carpeta
    this.handles = handles;
    this.spaces.set(spaces);
    if (legacy) await this.persist(); // fija los ids del formato anterior para que no cambien en cada carga
  }
  /**
   * Abre el selector de carpetas del sistema y la vincula con permiso de lectura y escritura.
   * Devuelve el id del espacio (si ya estaba vinculada, el existente) o null si se canceló.
   */
  async link(): Promise<string | null> {
    const picker = (window as unknown as {
      showDirectoryPicker(options: { mode: 'readwrite' }): Promise<LocalDirHandle>;
    }).showDirectoryPicker;

    let handle: LocalDirHandle;
    try {
      handle = await picker.call(window, { mode: 'readwrite' });
    } catch (e) {
      if ((e as DOMException).name === 'AbortError') return null; // el usuario canceló
      throw new LocalSpaceError('No se pudo vincular la carpeta del dispositivo.');
    }

    const existing = await this.findSame(handle);
    if (existing) {
      this.setStatus(existing, 'ready');
      return existing;
    }

    const id = crypto.randomUUID();
    this.handles.set(id, handle);
    this.spaces.update((list) => [...list, { id, name: handle.name, status: 'ready' }]);
    await this.persist();
    return id;
  }

  /** Vuelve a pedir el permiso (el navegador exige un clic del usuario tras recargar la página). */
  async grantAccess(id: string): Promise<boolean> {
    const handle = this.handles.get(id);
    if (!handle) return false;
    const granted = (await handle.requestPermission?.({ mode: 'readwrite' })) === 'granted';
    this.setStatus(id, granted ? 'ready' : 'needs-permission');
    return granted;
  }

  /** Quita el vínculo. No borra nada del dispositivo. */
  async unlink(id: string): Promise<void> {
    this.handles.delete(id);
    this.spaces.update((list) => list.filter((s) => s.id !== id));
    await this.persist();
  }

  space(id: string): LocalSpace | undefined {
    return this.spaces().find((s) => s.id === id);
  }

  // ---------- operaciones sobre el disco ----------

  /** Contenido de la carpeta `path` (relativa a la vinculada, p. ej. "Docs/2026"; vacío = raíz). */
  async list(id: string, path: string): Promise<LocalEntry[]> {
    const dir = await this.resolve(id, path);
    const entries: LocalEntry[] = [];
    for await (const handle of dir.values()) {
      if (handle.kind === 'directory') {
        entries.push({ name: handle.name, kind: 'directory', size: 0, mimeType: '', lastModified: 0 });
      } else {
        // Un archivo bloqueado o ilegible (p. ej. temporales de Office) no debe impedir listar el resto
        const file = await handle.getFile().catch(() => null);
        entries.push({
          name: handle.name, kind: 'file', size: file?.size ?? 0, mimeType: file?.type ?? '', lastModified: file?.lastModified ?? 0
        });
      }
    }
    return entries;
  }

  async createFolder(id: string, path: string, name: string): Promise<void> {
    const clean = this.validName(name);
    const dir = await this.resolve(id, path);
    if (await this.exists(dir, clean)) throw new LocalSpaceError('Ya existe un elemento con ese nombre.');
    await dir.getDirectoryHandle(clean, { create: true });
  }

  /** Escribe el archivo en el dispositivo; rechaza si ya existe uno con el mismo nombre. */
  async upload(id: string, path: string, file: File): Promise<void> {
    const clean = this.validName(file.name);
    const dir = await this.resolve(id, path);
    if (await this.exists(dir, clean)) throw new LocalSpaceError(`Ya existe "${clean}" en esta carpeta.`);
    await this.writeFile(dir, clean, file);
  }

  async getFile(id: string, path: string, name: string): Promise<File> {
    const dir = await this.resolve(id, path);
    return (await dir.getFileHandle(name)).getFile();
  }

  /** Elimina del dispositivo el archivo o la carpeta (con todo su contenido). */
  async remove(id: string, path: string, entry: LocalEntry): Promise<void> {
    const dir = await this.resolve(id, path);
    await dir.removeEntry(entry.name, { recursive: entry.kind === 'directory' });
  }

  /** Renombra en el dispositivo. Los navegadores no tienen "mover" en disco, así que se copia y se elimina el original. */
  async rename(id: string, path: string, entry: LocalEntry, newName: string): Promise<void> {
    const clean = this.validName(newName);
    if (clean === entry.name) return;
    const dir = await this.resolve(id, path);
    if (await this.exists(dir, clean)) throw new LocalSpaceError('Ya existe un elemento con ese nombre.');

    if (entry.kind === 'file') {
      const file = await (await dir.getFileHandle(entry.name)).getFile();
      await this.writeFile(dir, clean, file);
    } else {
      const source = await dir.getDirectoryHandle(entry.name);
      const target = await dir.getDirectoryHandle(clean, { create: true });
      await this.copyDirectory(source, target);
    }
    await dir.removeEntry(entry.name, { recursive: entry.kind === 'directory' });
  }

  /** Nombre válido para crear, subir o renombrar. */
  validName(name: string): string {
    const clean = name.trim();
    if (!NAME_PATTERN.test(clean)) throw new LocalSpaceError('Nombre no válido: sin / \\ : * ? " < > |');
    return clean;
  }

  // ---------- internos ----------

  private setStatus(id: string, status: LocalStatus): void {
    this.spaces.update((list) => list.map((s) => (s.id === id ? { ...s, status } : s)));
  }

  /** Id del espacio ya vinculado que apunta a la misma carpeta, si existe. */
  private async findSame(handle: LocalDirHandle): Promise<string | null> {
    for (const [id, known] of this.handles) {
      try {
        if (await known.isSameEntry?.(handle)) return id;
      } catch {
        // si no se puede comparar, se trata como una carpeta distinta
      }
    }
    return null;
  }

  private async resolve(id: string, path: string): Promise<LocalDirHandle> {
    let dir = this.handles.get(id);
    if (!dir) throw new LocalSpaceError('No hay una carpeta del dispositivo vinculada.');
    for (const part of path.split('/').filter(Boolean)) {
      dir = await dir.getDirectoryHandle(part);
    }
    return dir;
  }

  private async exists(dir: LocalDirHandle, name: string): Promise<boolean> {
    for await (const handle of dir.values()) {
      if (handle.name === name) return true;
    }
    return false;
  }

  private async writeFile(dir: LocalDirHandle, name: string, data: Blob): Promise<void> {
    const handle = await dir.getFileHandle(name, { create: true });
    const writable = await handle.createWritable();
    await writable.write(data);
    await writable.close();
  }

  private async copyDirectory(source: LocalDirHandle, target: LocalDirHandle): Promise<void> {
    for await (const handle of source.values()) {
      if (handle.kind === 'directory') {
        await this.copyDirectory(handle, await target.getDirectoryHandle(handle.name, { create: true }));
      } else {
        await this.writeFile(target, handle.name, await handle.getFile());
      }
    }
  }

  private async hasPermission(handle: LocalDirHandle): Promise<boolean> {
    try {
      return (await handle.queryPermission?.({ mode: 'readwrite' })) === 'granted';
    } catch {
      return false;
    }
  }

  // ---------- persistencia de los vínculos (IndexedDB, una lista por usuario) ----------

  private key(): string {
    return `local:${this.auth.currentUser()?.username ?? ''}`;
  }

  private openDb(): Promise<IDBDatabase> {
    return new Promise((resolve, reject) => {
      const request = indexedDB.open(DB_NAME, 1);
      request.onupgradeneeded = () => request.result.createObjectStore(STORE);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  }

  private async withStore<T>(mode: IDBTransactionMode, action: (store: IDBObjectStore) => IDBRequest<T>): Promise<T | null> {
    try {
      const db = await this.openDb();
      return await new Promise<T>((resolve, reject) => {
        const request = action(db.transaction(STORE, mode).objectStore(STORE));
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
    } catch {
      return null; // modo privado o IndexedDB bloqueado: los vínculos duran solo mientras la pestaña esté abierta
    }
  }

  /** Lee los vínculos guardados; acepta también el formato anterior (una sola carpeta sin id). */
  private async readStored(): Promise<{ items: StoredSpace[]; legacy: boolean }> {
    const value = await this.withStore<unknown>('readonly', (s) => s.get(this.key()));
    if (Array.isArray(value)) return { items: value as StoredSpace[], legacy: false };
    if (value && (value as LocalDirHandle).kind === 'directory') {
      return { items: [{ id: crypto.randomUUID(), handle: value as LocalDirHandle }], legacy: true };
    }
    return { items: [], legacy: false };
  }

  private async persist(): Promise<void> {
    const stored: StoredSpace[] = [...this.handles].map(([id, handle]) => ({ id, handle }));
    await this.withStore<unknown>('readwrite', (s) => (stored.length > 0 ? s.put(stored, this.key()) : s.delete(this.key())) as IDBRequest<unknown>);
  }
}
