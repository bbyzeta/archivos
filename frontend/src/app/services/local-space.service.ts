import { Injectable, computed, inject, signal } from '@angular/core';
import { AuthService } from './auth.service';

/*
 * Espacio local: una carpeta del dispositivo del usuario, vinculada mediante la File System Access API
 * (Chrome, Edge y derivados, en HTTPS o localhost). Todo lo que se haga aquí (crear, subir, renombrar, eliminar)
 * se aplica directamente sobre el disco del dispositivo; el servidor nunca recibe estos archivos.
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

/** Estado del vínculo: sin carpeta, con permiso pendiente (hay que confirmar tras recargar) o listo para usarse. */
export type LocalStatus = 'unlinked' | 'needs-permission' | 'ready';

/** Mismo criterio de nombres válidos que las carpetas del servidor. */
const NAME_PATTERN = /^(?!\.{1,2}$)[^\\/:*?"<>|\u0000-\u001f]+$/;

const DB_NAME = 'gestor-archivos';
const STORE = 'local-space';

export class LocalSpaceError extends Error {}

@Injectable({ providedIn: 'root' })
export class LocalSpaceService {
  private readonly auth = inject(AuthService);

  private readonly root = signal<LocalDirHandle | null>(null);
  readonly status = signal<LocalStatus>('unlinked');
  readonly rootName = computed(() => this.root()?.name ?? '');
  /** `showDirectoryPicker` no existe en Firefox/Safari ni en contextos no seguros. */
  readonly supported = typeof window !== 'undefined' && 'showDirectoryPicker' in window;

  // ---------- vínculo con la carpeta del dispositivo ----------

  /** Recupera la carpeta vinculada anteriormente (el navegador la guarda por usuario) y revisa su permiso. */
  async restore(): Promise<void> {
    if (!this.supported) return;
    const handle = await this.readStored();
    if (!handle) {
      this.root.set(null);
      this.status.set('unlinked');
      return;
    }
    this.root.set(handle);
    this.status.set(await this.hasPermission(handle) ? 'ready' : 'needs-permission');
  }

  /** Abre el selector de carpetas del sistema y la vincula con permiso de lectura y escritura. */
  async link(): Promise<boolean> {
    const picker = (window as unknown as {
      showDirectoryPicker(options: { mode: 'readwrite' }): Promise<LocalDirHandle>;
    }).showDirectoryPicker;
    try {
      const handle = await picker.call(window, { mode: 'readwrite' });
      await this.store(handle);
      this.root.set(handle);
      this.status.set('ready');
      return true;
    } catch (e) {
      if ((e as DOMException).name === 'AbortError') return false; // el usuario canceló
      throw new LocalSpaceError('No se pudo vincular la carpeta del dispositivo.');
    }
  }

  /** Vuelve a pedir el permiso (el navegador exige un clic del usuario tras recargar la página). */
  async grantAccess(): Promise<boolean> {
    const handle = this.root();
    if (!handle) return false;
    const granted = (await handle.requestPermission?.({ mode: 'readwrite' })) === 'granted';
    this.status.set(granted ? 'ready' : 'needs-permission');
    return granted;
  }

  /** Quita el vínculo. No borra nada del dispositivo. */
  async unlink(): Promise<void> {
    await this.removeStored();
    this.root.set(null);
    this.status.set('unlinked');
  }

  // ---------- operaciones sobre el disco ----------

  /** Contenido de la carpeta `path` (relativa a la vinculada, p. ej. "Docs/2026"; vacío = raíz). */
  async list(path: string): Promise<LocalEntry[]> {
    const dir = await this.resolve(path);
    const entries: LocalEntry[] = [];
    for await (const handle of dir.values()) {
      if (handle.kind === 'directory') {
        entries.push({ name: handle.name, kind: 'directory', size: 0, mimeType: '', lastModified: 0 });
      } else {
        const file = await handle.getFile();
        entries.push({ name: handle.name, kind: 'file', size: file.size, mimeType: file.type, lastModified: file.lastModified });
      }
    }
    return entries;
  }

  async createFolder(path: string, name: string): Promise<void> {
    const clean = this.validName(name);
    const dir = await this.resolve(path);
    if (await this.exists(dir, clean)) throw new LocalSpaceError('Ya existe un elemento con ese nombre.');
    await dir.getDirectoryHandle(clean, { create: true });
  }

  /** Escribe el archivo en el dispositivo; rechaza si ya existe uno con el mismo nombre. */
  async upload(path: string, file: File): Promise<void> {
    const clean = this.validName(file.name);
    const dir = await this.resolve(path);
    if (await this.exists(dir, clean)) throw new LocalSpaceError(`Ya existe "${clean}" en esta carpeta.`);
    await this.writeFile(dir, clean, file);
  }

  async getFile(path: string, name: string): Promise<File> {
    const dir = await this.resolve(path);
    return (await dir.getFileHandle(name)).getFile();
  }

  /** Elimina del dispositivo el archivo o la carpeta (con todo su contenido). */
  async remove(path: string, entry: LocalEntry): Promise<void> {
    const dir = await this.resolve(path);
    await dir.removeEntry(entry.name, { recursive: entry.kind === 'directory' });
  }

  /** Renombra en el dispositivo. Los navegadores no tienen "mover" en disco, así que se copia y se elimina el original. */
  async rename(path: string, entry: LocalEntry, newName: string): Promise<void> {
    const clean = this.validName(newName);
    if (clean === entry.name) return;
    const dir = await this.resolve(path);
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

  private async resolve(path: string): Promise<LocalDirHandle> {
    let dir = this.root();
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

  // ---------- persistencia del vínculo (IndexedDB, una carpeta por usuario) ----------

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
      return null; // modo privado o IndexedDB bloqueado: el vínculo dura solo mientras la pestaña esté abierta
    }
  }

  private async readStored(): Promise<LocalDirHandle | null> {
    return (await this.withStore<LocalDirHandle | undefined>('readonly', (s) => s.get(this.key()))) ?? null;
  }

  private async store(handle: LocalDirHandle): Promise<void> {
    await this.withStore('readwrite', (s) => s.put(handle, this.key()));
  }

  private async removeStored(): Promise<void> {
    await this.withStore('readwrite', (s) => s.delete(this.key()));
  }
}
