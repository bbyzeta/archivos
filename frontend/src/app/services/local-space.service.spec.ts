import { TestBed } from '@angular/core/testing';
import { AuthService } from './auth.service';
import { LocalDirHandle, LocalFileHandle, LocalSpaceError, LocalSpaceService } from './local-space.service';

/** Sistema de archivos en memoria que imita la File System Access API. */
class FakeFile implements LocalFileHandle {
  readonly kind = 'file' as const;
  constructor(public name: string, public content = '') {}
  async getFile(): Promise<File> {
    return new File([this.content], this.name, { type: 'text/plain' });
  }
  async createWritable() {
    return {
      write: async (data: Blob) => { this.content = await data.text(); },
      close: async () => undefined
    };
  }
}

class FakeDir implements LocalDirHandle {
  readonly kind = 'directory' as const;
  children = new Map<string, FakeFile | FakeDir>();
  constructor(public name: string) {}

  async *values() {
    for (const child of this.children.values()) yield child;
  }
  async getDirectoryHandle(name: string, options?: { create?: boolean }): Promise<LocalDirHandle> {
    let child = this.children.get(name);
    if (!child && options?.create) {
      child = new FakeDir(name);
      this.children.set(name, child);
    }
    if (!(child instanceof FakeDir)) throw new DOMException('No existe', 'NotFoundError');
    return child;
  }
  async getFileHandle(name: string, options?: { create?: boolean }): Promise<LocalFileHandle> {
    let child = this.children.get(name);
    if (!child && options?.create) {
      child = new FakeFile(name);
      this.children.set(name, child);
    }
    if (!(child instanceof FakeFile)) throw new DOMException('No existe', 'NotFoundError');
    return child;
  }
  async removeEntry(name: string): Promise<void> {
    if (!this.children.delete(name)) throw new DOMException('No existe', 'NotFoundError');
  }
  file(name: string, content = ''): this {
    this.children.set(name, new FakeFile(name, content));
    return this;
  }
}

describe('LocalSpaceService', () => {
  let service: LocalSpaceService;
  let root: FakeDir;

  beforeEach(async () => {
    root = new FakeDir('Mis documentos');
    (window as unknown as Record<string, unknown>)['showDirectoryPicker'] = async () => root;

    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [{ provide: AuthService, useValue: { currentUser: () => ({ username: 'ana' }) } }]
    });
    service = TestBed.inject(LocalSpaceService);
    await service.link();
  });

  afterEach(() => {
    delete (window as unknown as Record<string, unknown>)['showDirectoryPicker'];
  });

  it('al vincular queda listo y expone el nombre de la carpeta', () => {
    expect(service.status()).toBe('ready');
    expect(service.rootName()).toBe('Mis documentos');
  });

  it('lista archivos y carpetas con su tamaño', async () => {
    root.file('a.txt', 'hola');
    await service.createFolder('', 'Docs');

    const entries = await service.list('');

    expect(entries.map((e) => `${e.kind}:${e.name}`).sort()).toEqual(['directory:Docs', 'file:a.txt']);
    expect(entries.find((e) => e.name === 'a.txt')?.size).toBe(4);
  });

  it('crear carpeta se aplica en el disco y rechaza nombres repetidos o inválidos', async () => {
    await service.createFolder('', 'Docs');

    expect(root.children.has('Docs')).toBe(true);
    await expect(service.createFolder('', 'Docs')).rejects.toBeInstanceOf(LocalSpaceError);
    await expect(service.createFolder('', '../x')).rejects.toBeInstanceOf(LocalSpaceError);
    await expect(service.createFolder('', '..')).rejects.toBeInstanceOf(LocalSpaceError);
  });

  it('sube archivos a una subcarpeta y no sobrescribe los existentes', async () => {
    await service.createFolder('', 'Docs');

    await service.upload('Docs', new File(['contenido'], 'nota.txt'));

    const docs = root.children.get('Docs') as FakeDir;
    expect((docs.children.get('nota.txt') as FakeFile).content).toBe('contenido');
    await expect(service.upload('Docs', new File(['otro'], 'nota.txt'))).rejects.toBeInstanceOf(LocalSpaceError);
    expect((docs.children.get('nota.txt') as FakeFile).content).toBe('contenido');
  });

  it('eliminar quita el elemento del disco', async () => {
    root.file('a.txt');
    const [entry] = await service.list('');

    await service.remove('', entry);

    expect(root.children.size).toBe(0);
  });

  it('renombrar un archivo conserva el contenido y elimina el nombre anterior', async () => {
    root.file('a.txt', 'datos');
    const [entry] = await service.list('');

    await service.rename('', entry, 'b.txt');

    expect(root.children.has('a.txt')).toBe(false);
    expect((root.children.get('b.txt') as FakeFile).content).toBe('datos');
  });

  it('renombrar una carpeta mueve todo su contenido, incluidas subcarpetas', async () => {
    const docs = new FakeDir('Docs').file('x.txt', '1');
    docs.children.set('Sub', new FakeDir('Sub').file('y.txt', '2'));
    root.children.set('Docs', docs);
    const entry = (await service.list('')).find((e) => e.name === 'Docs')!;

    await service.rename('', entry, 'Archivo');

    expect(root.children.has('Docs')).toBe(false);
    const renamed = root.children.get('Archivo') as FakeDir;
    expect((renamed.children.get('x.txt') as FakeFile).content).toBe('1');
    expect(((renamed.children.get('Sub') as FakeDir).children.get('y.txt') as FakeFile).content).toBe('2');
  });

  it('no renombra sobre un nombre que ya existe', async () => {
    root.file('a.txt', 'A').file('b.txt', 'B');
    const entry = (await service.list('')).find((e) => e.name === 'a.txt')!;

    await expect(service.rename('', entry, 'b.txt')).rejects.toBeInstanceOf(LocalSpaceError);

    expect((root.children.get('b.txt') as FakeFile).content).toBe('B');
    expect(root.children.has('a.txt')).toBe(true);
  });

  it('desvincular no borra nada del dispositivo', async () => {
    root.file('a.txt');

    await service.unlink();

    expect(service.status()).toBe('unlinked');
    expect(root.children.has('a.txt')).toBe(true);
    await expect(service.list('')).rejects.toBeInstanceOf(LocalSpaceError);
  });
});
