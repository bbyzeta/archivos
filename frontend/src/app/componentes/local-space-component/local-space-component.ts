import { DatePipe } from '@angular/common';
import { Component, HostListener, computed, effect, inject, signal, untracked } from '@angular/core';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { filter, interval, map } from 'rxjs';
import { LocalEntry, LocalSpaceError, LocalSpaceService } from '../../services/local-space.service';
import { joinPath } from '../../utils/file-explorer';
import { fileIcon, fileType, formatSize, isPreviewable } from '../../utils/file-format';
import { DEFAULT_FOLDER_COLOR } from '../../utils/folder-colors';
import { AlertaService } from '../alerts/alert-component';
import { BreadcrumbComponent } from '../breadcrumb-component/breadcrumb-component';
import { NavbarComponent } from '../navbar-component/navbar-component';

/** Cada cuánto se relee la carpeta para reflejar cambios hechos fuera de la aplicación. */
const REFRESH_MS = 5000;

type SortKey = 'name' | 'size' | 'date';

/** Espacio local: explorador de una carpeta del dispositivo; los cambios se aplican directamente en el disco. */
@Component({
  selector: 'app-local-space',
  standalone: true,
  imports: [DatePipe, ReactiveFormsModule, RouterLink, NavbarComponent, BreadcrumbComponent],
  templateUrl: './local-space-component.html',
  styleUrl: './local-space-component.scss'
})
export class LocalSpaceComponent {
  protected readonly local = inject(LocalSpaceService);
  private readonly alerts = inject(AlertaService);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly fb = inject(FormBuilder);

  /** Espacio que se está viendo (query param `space`); vacío = lista de espacios vinculados. */
  readonly spaceId = toSignal(
    this.route.queryParamMap.pipe(map((params) => params.get('space') ?? '')),
    { initialValue: this.route.snapshot.queryParamMap.get('space') ?? '' });
  readonly space = computed(() => this.local.spaces().find((s) => s.id === this.spaceId()));

  readonly currentPath = toSignal(
    this.route.queryParamMap.pipe(map((params) => params.get('path') ?? '')),
    { initialValue: this.route.snapshot.queryParamMap.get('path') ?? '' });

  readonly entries = signal<LocalEntry[]>([]);
  readonly loading = signal(true);
  readonly busy = signal(false);
  readonly dragging = signal(false);
  readonly sortKey = signal<SortKey>('name');
  readonly sortAsc = signal(true);
  readonly defaultColor = DEFAULT_FOLDER_COLOR;

  /** Carpetas primero y luego archivos, ordenados por la columna elegida. */
  readonly sorted = computed(() => {
    const sign = this.sortAsc() ? 1 : -1;
    const key = this.sortKey();
    const byName = (a: LocalEntry, b: LocalEntry) => a.name.localeCompare(b.name, 'es', { numeric: true, sensitivity: 'base' });
    return [...this.entries()].sort((a, b) => {
      if (a.kind !== b.kind) return a.kind === 'directory' ? -1 : 1;
      if (key === 'size' && a.kind === 'file') return (a.size - b.size) * sign || byName(a, b);
      if (key === 'date' && a.kind === 'file') return (a.lastModified - b.lastModified) * sign || byName(a, b);
      return byName(a, b) * (key === 'name' ? sign : 1);
    });
  });

  readonly summary = computed(() => {
    const folders = this.entries().filter((e) => e.kind === 'directory').length;
    const files = this.entries().length - folders;
    return `${folders} ${folders === 1 ? 'carpeta' : 'carpetas'} · ${files} ${files === 1 ? 'archivo' : 'archivos'}`;
  });

  // Modal de nombre: crear carpeta o renombrar
  readonly nameModal = signal<{ mode: 'create' } | { mode: 'rename'; entry: LocalEntry } | null>(null);
  readonly nameForm = this.fb.nonNullable.group({ name: ['', [Validators.required, Validators.maxLength(150)]] });

  protected readonly formatSize = formatSize;
  protected readonly fileType = fileType;
  protected readonly fileIcon = fileIcon;
  protected readonly isPreviewable = isPreviewable;

  constructor() {
    void this.init();

    // Al cambiar de espacio o de subcarpeta (o cuando se concede el permiso) se vuelve a leer el disco
    effect(() => {
      const id = this.spaceId();
      const path = this.currentPath();
      const ready = this.space()?.status === 'ready';
      untracked(() => {
        this.entries.set([]);
        if (id && ready) void this.reload();
      });
    });

    // Los cambios hechos fuera de la aplicación (en el explorador de archivos del sistema) se reflejan solos
    interval(REFRESH_MS).pipe(
      filter(() => !document.hidden && this.space()?.status === 'ready' && !this.busy() && !this.nameModal()),
      takeUntilDestroyed()
    ).subscribe(() => void this.reload(true));
  }

  private async init(): Promise<void> {
    await this.local.restore();
    this.loading.set(false);
  }

  // ---------- vínculo ----------

  /** Vincula otra carpeta del dispositivo y la abre. */
  async link(): Promise<void> {
    try {
      const id = await this.local.link();
      if (id) this.router.navigate([], { relativeTo: this.route, queryParams: { space: id, path: null } });
    } catch (e) {
      this.showError(e);
    }
  }

  async grantAccess(id: string): Promise<void> {
    await this.local.grantAccess(id);
  }

  async unlink(id: string): Promise<void> {
    const name = this.local.space(id)?.name ?? '';
    const confirmed = await this.alerts.confirmarAccion(
      '¿Desvincular carpeta?',
      `Se quita "${name}" de esta aplicación. No se borra nada de tu dispositivo.`,
      'Sí, desvincular');
    if (!confirmed) return;
    await this.local.unlink(id);
    if (this.spaceId() === id) this.router.navigate([], { relativeTo: this.route, queryParams: { space: null, path: null } });
  }

  // ---------- navegación ----------

  openFolder(path: string): void {
    this.router.navigate([], { relativeTo: this.route, queryParams: { space: this.spaceId(), path: path || null } });
  }

  sortBy(key: SortKey): void {
    if (this.sortKey() === key) {
      this.sortAsc.update((v) => !v);
    } else {
      this.sortKey.set(key);
      this.sortAsc.set(true);
    }
  }

  sortIcon(key: SortKey): string {
    if (this.sortKey() !== key) return 'bi-chevron-expand';
    return this.sortAsc() ? 'bi-chevron-up' : 'bi-chevron-down';
  }

  open(entry: LocalEntry): void {
    if (entry.kind === 'directory') {
      this.openFolder(joinPath(this.currentPath(), entry.name));
    } else {
      void this.openFile(entry);
    }
  }

  /** Ver en una pestaña nueva si el navegador puede mostrarlo; si no, se descarga una copia. */
  async openFile(entry: LocalEntry): Promise<void> {
    // La pestaña se abre de inmediato (dentro del clic) para que el bloqueador de ventanas no la impida
    const tab = isPreviewable(entry) ? window.open('', '_blank') : null;
    try {
      const file = await this.local.getFile(this.spaceId(), this.currentPath(), entry.name);
      const url = URL.createObjectURL(file);
      if (tab) {
        tab.location.href = url;
      } else {
        const link = document.createElement('a');
        link.href = url;
        link.download = entry.name;
        link.click();
      }
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch (e) {
      tab?.close();
      this.showError(e, 'No se pudo abrir el archivo.');
    }
  }

  // ---------- cambios en el disco ----------

  openCreate(): void {
    this.nameForm.reset({ name: '' });
    this.nameModal.set({ mode: 'create' });
  }

  openRename(entry: LocalEntry): void {
    this.nameForm.reset({ name: entry.name });
    this.nameModal.set({ mode: 'rename', entry });
  }

  closeNameModal(): void {
    if (!this.busy()) this.nameModal.set(null);
  }

  @HostListener('document:keydown.escape')
  onEscape(): void {
    if (this.nameModal()) this.closeNameModal();
  }

  async submitName(): Promise<void> {
    const modal = this.nameModal();
    if (!modal) return;
    if (this.nameForm.invalid) {
      this.nameForm.markAllAsTouched();
      return;
    }
    const name = this.nameForm.controls.name.value;
    await this.run(async () => {
      if (modal.mode === 'create') {
        await this.local.createFolder(this.spaceId(), this.currentPath(), name);
      } else {
        await this.local.rename(this.spaceId(), this.currentPath(), modal.entry, name);
      }
      this.nameModal.set(null);
    }, modal.mode === 'create' ? 'No se pudo crear la carpeta.' : 'No se pudo renombrar.');
  }

  invalidName(): boolean {
    const control = this.nameForm.controls.name;
    return control.invalid && (control.dirty || control.touched);
  }

  async remove(entry: LocalEntry): Promise<void> {
    const what = entry.kind === 'directory'
      ? `la carpeta "${entry.name}" con todo su contenido`
      : `el archivo "${entry.name}"`;
    const confirmed = await this.alerts.confirmarAccion(
      '¿Eliminar del dispositivo?',
      `Se eliminará ${what} de tu dispositivo. Esta acción no se puede deshacer.`,
      'Sí, eliminar');
    if (!confirmed) return;
    await this.run(() => this.local.remove(this.spaceId(), this.currentPath(), entry), 'No se pudo eliminar.');
  }

  onFilesSelected(event: Event): void {
    const input = event.target as HTMLInputElement;
    void this.uploadFiles(Array.from(input.files ?? []));
    input.value = '';
  }

  onDragOver(event: DragEvent): void {
    event.preventDefault();
    this.dragging.set(true);
  }

  onDragLeave(): void {
    this.dragging.set(false);
  }

  onDrop(event: DragEvent): void {
    event.preventDefault();
    this.dragging.set(false);
    void this.uploadFiles(Array.from(event.dataTransfer?.files ?? []).filter((f) => f.type !== '' || f.size > 0));
  }

  /** Copia los archivos a la carpeta del dispositivo; informa de los que no se pudieron guardar. */
  private async uploadFiles(files: File[]): Promise<void> {
    if (files.length === 0) return;
    await this.run(async () => {
      const failed: string[] = [];
      for (const file of files) {
        try {
          await this.local.upload(this.spaceId(), this.currentPath(), file);
        } catch (e) {
          failed.push(e instanceof LocalSpaceError ? e.message : `No se pudo guardar "${file.name}".`);
        }
      }
      if (failed.length > 0) this.alerts.mostrarAlertaError(failed.join('\n'));
    }, 'No se pudieron guardar los archivos.');
  }

  // ---------- internos ----------

  private async run(action: () => Promise<void>, fallback: string): Promise<void> {
    this.busy.set(true);
    try {
      await action();
      await this.reload();
    } catch (e) {
      this.showError(e, fallback);
    } finally {
      this.busy.set(false);
    }
  }

  /** Relee el disco. Si la carpeta actual ya no existe (se borró fuera de la aplicación), vuelve a la raíz. */
  private async reload(silent = false): Promise<void> {
    const id = this.spaceId();
    const path = this.currentPath();
    if (!id || this.space()?.status !== 'ready') return;
    try {
      const entries = await this.local.list(id, path);
      if (id === this.spaceId() && path === this.currentPath()) this.entries.set(entries);
    } catch {
      if (path) {
        // La subcarpeta ya no existe (se borró fuera de la aplicación): se vuelve a la raíz del espacio
        this.router.navigate([], { relativeTo: this.route, queryParams: { space: id, path: null } });
      } else if (!silent) {
        this.alerts.mostrarAlertaError('No se pudo leer la carpeta del dispositivo.');
      }
    }
  }

  private showError(e: unknown, fallback = 'Ocurrió un error con la carpeta del dispositivo.'): void {
    this.alerts.mostrarAlertaError(e instanceof LocalSpaceError ? e.message : fallback);
  }
}
