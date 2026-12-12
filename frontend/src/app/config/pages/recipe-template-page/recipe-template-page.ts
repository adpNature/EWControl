import { DatePipe } from '@angular/common';
import {
  Component,
  ElementRef,
  OnInit,
  computed,
  inject,
  linkedSignal,
  signal,
} from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { ApiError } from '../../../core/http/api-error.model';
import { ConfirmDialogComponent } from '../../../shared/ui/confirm-dialog/confirm-dialog.component';
import { ToastService } from '../../../shared/ui/toast/toast.service';
import { RecipeTemplateApiService } from '../../../recipes/adapters/recipe-template-api.service';
import { RecipeLayoutDevice } from '../../../recipes/components/recipe-layout/recipe-layout.component';
import {
  RecipeTreeFormComponent,
  TreeValueChange,
} from '../../../recipes/components/recipe-tree-form/recipe-tree-form.component';
import {
  RecipeTemplate,
  RecipeTemplateImpact,
  RecipeTemplateIssue,
  RecipeTemplateVariable,
  RecipeVariableMode,
} from '../../../recipes/entities/recipe-template.model';
import { RecipePath } from '../../../recipes/entities/recipe.model';
import { variableLabel } from '../../../recipes/use-cases/recipe-rules';
import { bulkSummary, undoBulk, BulkResult } from '../../../recipes/use-cases/recipe-template-bulk';
import {
  DimensionDrafts,
  DimensionRows,
  EditorRow,
  MAX_DIMENSION_NAME_LENGTH,
  MODE_OPTIONS,
  TemplateErrors,
  conditionCandidatesFor,
  defaultDimensionName,
  dimensionCounts,
  emptyErrors,
  impactMessage,
  isVisibleMode,
  layoutErrorCount,
  mapServerIssues,
  modeCounts,
  previewVariableSet,
  staleConfigMessage,
  syncPlacement,
  templateErrorMessage,
  toDimensionDrafts,
  toDimensionRows,
  toTemplateRequest,
  usedDimensions,
  validateTemplateDraft,
  variableErrorCount,
  withDimensionDefaults,
} from '../../../recipes/use-cases/recipe-template-rules';
import {
  flattenTree,
  previewDraft,
  setNodeValue,
  copyPrevious,
  toFormModel,
  trimSubrecipes,
} from '../../../recipes/use-cases/recipe-tree';
import { HasUnsavedChanges } from '../../../recipes/use-cases/unsaved-recipe-changes.guard';
import { RecipeLayoutEditorComponent } from '../../components/recipe-layout-editor/recipe-layout-editor.component';
import {
  BulkApplied,
  RecipeTemplateBulkBarComponent,
} from '../../components/recipe-template-bulk-bar/recipe-template-bulk-bar.component';
import { RecipeTemplateVariableRowComponent } from '../../components/recipe-template-variable-row/recipe-template-variable-row.component';

type Tab = 'variables' | 'layout' | 'preview';
type ModeFilter = 'ALL' | 'UNCONFIGURED' | RecipeVariableMode;
type DimensionFilter = 'ALL' | number;

const TABS: readonly { id: Tab; label: string }[] = [
  { id: 'variables', label: 'Variables' },
  { id: 'layout', label: 'Disposición' },
  { id: 'preview', label: 'Vista previa' },
];

const DEVICES: readonly { id: RecipeLayoutDevice; label: string }[] = [
  { id: 'mobile', label: 'Móvil' },
  { id: 'tablet', label: 'Tablet' },
  { id: 'desktop', label: 'Escritorio' },
];

/**
 * docs/specs/26-receta-base.md, "Pantalla de la receta base": un administrador
 * decide qué variables aparecen en el formulario de recetas, cuáles tienen un
 * valor fijo, sus reglas y cómo se colocan, y lo comprueba en la vista previa.
 * Antes de guardar se calcula cuántas recetas quedarían incompletas.
 * docs/specs/27-dimensiones-subrecetas.md añade la dimensión de cada variable,
 * las variables de bucle, las condiciones, la selección múltiple con acciones
 * en bloque (con «Deshacer») y una disposición por dimensión.
 */
@Component({
  selector: 'app-recipe-template-page',
  standalone: true,
  imports: [
    RouterLink,
    ConfirmDialogComponent,
    RecipeTemplateVariableRowComponent,
    RecipeTemplateBulkBarComponent,
    RecipeLayoutEditorComponent,
    RecipeTreeFormComponent,
  ],
  providers: [DatePipe],
  templateUrl: './recipe-template-page.html',
  styleUrl: './recipe-template-page.scss',
})
export class RecipeTemplatePage implements OnInit, HasUnsavedChanges {
  private readonly route = inject(ActivatedRoute);
  private readonly api = inject(RecipeTemplateApiService);
  private readonly toasts = inject(ToastService);
  private readonly datePipe = inject(DatePipe);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);

  readonly machineId = this.route.snapshot.paramMap.get('machineId')!;
  readonly tabs = TABS;
  readonly devices = DEVICES;
  readonly modeOptions = MODE_OPTIONS;
  readonly maxDimensionName = MAX_DIMENSION_NAME_LENGTH;

  readonly loading = signal(true);
  readonly loadError = signal<string | null>(null);
  readonly template = signal<RecipeTemplate | null>(null);
  readonly variables = signal<RecipeTemplateVariable[]>([]);
  readonly rows = signal<DimensionRows>({ [1]: [] });
  readonly dimensionDrafts = signal<DimensionDrafts>({});
  readonly activeTab = signal<Tab>('variables');
  readonly activeDimension = signal(1);
  readonly filter = signal('');
  readonly modeFilter = signal<ModeFilter>('ALL');
  readonly dimensionFilter = signal<DimensionFilter>('ALL');
  readonly device = signal<RecipeLayoutDevice>('desktop');
  /** Variables seleccionadas; se mantienen al cambiar de filtro (spec 27). */
  readonly selected = signal<ReadonlySet<string>>(new Set());
  private lastToggled: string | null = null;

  readonly submitted = signal(false);
  readonly saving = signal(false);
  readonly formError = signal<string | null>(null);
  readonly serverErrors = signal<TemplateErrors | null>(null);
  readonly pendingImpact = signal<RecipeTemplateImpact | null>(null);
  readonly conflictOpen = signal(false);

  private savedSnapshot = '';
  private saved = false;

  readonly counts = computed(() => modeCounts(this.variables()));
  readonly unconfiguredCount = computed(
    () => this.variables().filter((variable) => variable.isUnconfigured).length,
  );

  /** Errores del cliente tras intentar guardar, o los del Backend mientras no se toque nada. */
  readonly errors = computed<TemplateErrors>(() => {
    if (this.serverErrors()) {
      return this.serverErrors()!;
    }
    return this.submitted()
      ? validateTemplateDraft(this.variables(), this.rows(), this.dimensionDrafts())
      : emptyErrors();
  });

  readonly variableErrors = computed(() => variableErrorCount(this.errors()));
  readonly layoutErrors = computed(() => layoutErrorCount(this.errors()));

  readonly filteredVariables = computed(() => {
    const text = normalize(this.filter());
    const mode = this.modeFilter();
    const dimension = this.dimensionFilter();
    return this.variables().filter((variable) => {
      if (dimension !== 'ALL' && variable.config.dimension !== dimension) {
        return false;
      }
      if (mode === 'UNCONFIGURED' && !variable.isUnconfigured) {
        return false;
      }
      if (mode !== 'ALL' && mode !== 'UNCONFIGURED' && variable.config.mode !== mode) {
        return false;
      }
      return (
        !text ||
        normalize(
          `${variable.signalVariableName} ${variable.config.label ?? ''} ${variable.comment ?? ''}`,
        ).includes(text)
      );
    });
  });

  /** Número de variables de cada dimensión, para el resumen y el filtro. */
  readonly dimensionSummary = computed(() =>
    [...dimensionCounts(this.variables()).entries()].sort(([a], [b]) => a - b),
  );

  /** Dimensiones con alguna variable que llega a la máquina (siempre la 1). */
  readonly layoutDimensions = computed(() => usedDimensions(this.variables()));

  /** La dimensión que se edita en «Disposición» (la 1 si la elegida se ha quedado vacía). */
  readonly currentDimension = computed(() =>
    this.layoutDimensions().includes(this.activeDimension()) ? this.activeDimension() : 1,
  );

  /** Nombres de dimensión escritos por el administrador, para los selectores de las filas. */
  readonly dimensionNames = computed<Record<number, string>>(() =>
    Object.fromEntries(
      Object.entries(this.dimensionDrafts())
        .filter(
          ([number, draft]) =>
            draft.name.trim() !== '' && draft.name.trim() !== defaultDimensionName(Number(number)),
        )
        .map(([number, draft]) => [Number(number), draft.name.trim()]),
    ),
  );

  readonly titleVariables = computed(
    () =>
      new Set(
        Object.values(this.dimensionDrafts())
          .map((draft) => draft.titleVariable)
          .filter((name): name is string => name !== null),
      ),
  );

  readonly shownNames = computed(() =>
    this.filteredVariables().map((variable) => variable.signalVariableName),
  );
  readonly allShownSelected = computed(
    () =>
      this.shownNames().length > 0 && this.shownNames().every((name) => this.selected().has(name)),
  );
  readonly someShownSelected = computed(
    () => !this.allShownSelected() && this.shownNames().some((name) => this.selected().has(name)),
  );
  /**
   * La barra de acciones solo tiene sentido en la pestaña «Variables», que es
   * donde se marca la selección; la selección se conserva al cambiar de pestaña.
   */
  readonly showBulkBar = computed(
    () => this.activeTab() === 'variables' && this.selected().size > 0,
  );

  readonly preview = computed(() =>
    previewVariableSet(this.variables(), this.rows(), this.dimensionDrafts()),
  );
  readonly previewModel = computed(() => toFormModel(this.preview()));
  /** Árbol de la vista previa: se rehace al cambiar la receta base y se puede tocar. */
  readonly previewRoot = linkedSignal(() => previewDraft(this.previewModel()));
  readonly previewStates = computed(() => flattenTree(this.previewModel(), this.previewRoot()));

  readonly lastSaved = computed(() => {
    const template = this.template();
    if (!template?.updatedAt) {
      return null;
    }
    return `${this.datePipe.transform(template.updatedAt, 'short') ?? ''} · ${template.updatedByEmail ?? ''}`;
  });

  ngOnInit(): void {
    this.load();
  }

  hasUnsavedChanges(): boolean {
    return !this.saved && !this.loading() && this.snapshot() !== this.savedSnapshot;
  }

  // --- Pestañas (patrón WAI-ARIA: flechas para cambiar, Inicio/Fin) ---

  selectTab(tab: Tab): void {
    this.activeTab.set(tab);
  }

  onTabKeydown(event: KeyboardEvent): void {
    const index = TABS.findIndex((tab) => tab.id === this.activeTab());
    const moves = new Map<string, number>([
      ['ArrowRight', (index + 1) % TABS.length],
      ['ArrowLeft', (index - 1 + TABS.length) % TABS.length],
      ['Home', 0],
      ['End', TABS.length - 1],
    ]);
    const next = moves.get(event.key);
    if (next === undefined) {
      return;
    }
    event.preventDefault();
    this.activeTab.set(TABS[next].id);
    setTimeout(() =>
      this.host.nativeElement.querySelector<HTMLElement>(`#template-tab-${TABS[next].id}`)?.focus(),
    );
  }

  /** Errores de una dimensión en «Disposición»: los suyos y los de sus filas y elementos. */
  dimensionErrorCount(dimension: number): number {
    const errors = this.errors();
    const rows = this.rows()[dimension] ?? [];
    const rowErrors = rows.filter((row) => errors.rows[row.uid]).length;
    const itemErrors = rows
      .flatMap((row) => row.items)
      .filter((item) => errors.items[item.uid]).length;
    return (errors.dimensions[dimension]?.length ?? 0) + rowErrors + itemErrors;
  }

  tabErrorCount(tab: Tab): number {
    if (tab === 'variables') {
      return this.variableErrors();
    }
    return tab === 'layout' ? this.layoutErrors() : 0;
  }

  // --- Variables ---

  onFilterInput(event: Event): void {
    this.filter.set((event.target as HTMLInputElement).value);
  }

  onModeFilter(event: Event): void {
    this.modeFilter.set((event.target as HTMLSelectElement).value as ModeFilter);
  }

  onDimensionFilter(event: Event): void {
    const value = (event.target as HTMLSelectElement).value;
    this.dimensionFilter.set(value === 'ALL' ? 'ALL' : Number(value));
  }

  dimensionLabel(dimension: number): string {
    if (dimension === 1) {
      return 'Receta';
    }
    const fallback = defaultDimensionName(dimension);
    const name = this.dimensionDrafts()[dimension]?.name.trim();
    return name && name !== fallback ? `${fallback} · ${name}` : fallback;
  }

  dotClass(mode: RecipeVariableMode): string {
    return `template-page__dot template-page__dot--${mode.toLowerCase().replace('_', '-')}`;
  }

  /**
   * Aplica el cambio y mantiene la disposición: la que pasa a visible se coloca
   * al final de la cuadrícula de su dimensión; la que se oculta, se quita; la que
   * cambia de dimensión, se mueve. Marcar una variable de bucle desmarca la que
   * hubiera en su dimensión, con un aviso.
   */
  updateVariable(next: RecipeTemplateVariable): void {
    const previous = this.variables().find(
      (variable) => variable.signalVariableName === next.signalVariableName,
    );
    let replaced: RecipeTemplateVariable | undefined;
    if (next.config.repeatsDimension && !previous?.config.repeatsDimension) {
      replaced = this.variables().find(
        (variable) =>
          variable.signalVariableName !== next.signalVariableName &&
          variable.config.repeatsDimension &&
          variable.config.dimension === next.config.dimension,
      );
    }
    this.variables.update((variables) =>
      variables.map((variable) => {
        if (variable.signalVariableName === next.signalVariableName) {
          return next;
        }
        return variable.signalVariableName === replaced?.signalVariableName
          ? { ...variable, config: { ...variable.config, repeatsDimension: false } }
          : variable;
      }),
    );
    if (previous) {
      this.rows.update((rows) => syncPlacement(rows, previous, next));
    }
    if (replaced) {
      this.toasts.show({
        type: 'info',
        message: `«${this.labelOf(replaced)}» ya no repite la dimensión ${next.config.dimension + 1}: ahora la repite «${this.labelOf(next)}».`,
      });
    }
    this.clearServerErrors();
  }

  errorsOf(variable: RecipeTemplateVariable) {
    return this.errors().variables[variable.signalVariableName];
  }

  conditionErrorsOf(variable: RecipeTemplateVariable) {
    return this.errors().conditions[variable.signalVariableName];
  }

  candidatesOf(variable: RecipeTemplateVariable): RecipeTemplateVariable[] {
    return conditionCandidatesFor(this.variables(), variable);
  }

  // --- Selección múltiple ---

  /** Marca o desmarca una variable; con Mayúsculas, todo el rango desde la última pulsada. */
  toggleSelection(name: string, shiftKey: boolean): void {
    const shown = this.shownNames();
    const next = new Set(this.selected());
    const select = !next.has(name);
    const from = this.lastToggled ? shown.indexOf(this.lastToggled) : -1;
    const to = shown.indexOf(name);
    if (shiftKey && from >= 0 && to >= 0) {
      for (const entry of shown.slice(Math.min(from, to), Math.max(from, to) + 1)) {
        if (select) {
          next.add(entry);
        } else {
          next.delete(entry);
        }
      }
    } else if (select) {
      next.add(name);
    } else {
      next.delete(name);
    }
    this.lastToggled = name;
    this.selected.set(next);
  }

  /** Casilla de la cabecera: selecciona las que se muestran o, si ya lo están, las quita. */
  toggleShown(): void {
    const next = new Set(this.selected());
    const deselect = this.allShownSelected();
    for (const name of this.shownNames()) {
      if (deselect) {
        next.delete(name);
      } else {
        next.add(name);
      }
    }
    this.selected.set(next);
  }

  clearSelection(): void {
    this.selected.set(new Set());
    this.lastToggled = null;
  }

  /** Aplica el resultado de una acción en bloque y ofrece deshacerla. */
  onBulkApplied({ action, result }: BulkApplied): void {
    if (result.previous.length === 0) {
      return;
    }
    this.applyBulkResult(result.previous, result.variables);
    this.toasts.show({
      type: result.skipped.length > 0 ? 'warning' : 'success',
      message: `${action}. ${bulkSummary(result)}`,
      action: { label: 'Deshacer', run: () => this.undoBulkAction(result) },
    });
  }

  private undoBulkAction(result: BulkResult): void {
    const current = this.variables();
    const changed = result.previous
      .map((previous) =>
        current.find((variable) => variable.signalVariableName === previous.signalVariableName),
      )
      .filter((variable): variable is RecipeTemplateVariable => variable !== undefined);
    this.applyBulkResult(changed, undoBulk(current, result.previous));
  }

  /** Cambia las variables y mueve en la disposición las que cambian de dimensión o de visibilidad. */
  private applyBulkResult(
    before: readonly RecipeTemplateVariable[],
    variables: RecipeTemplateVariable[],
  ): void {
    this.variables.set(variables);
    this.rows.update((rows) =>
      before.reduce((current, previous) => {
        const next = variables.find(
          (variable) => variable.signalVariableName === previous.signalVariableName,
        );
        return next ? syncPlacement(current, previous, next) : current;
      }, rows),
    );
    this.clearServerErrors();
  }

  // --- Disposición ---

  selectDimension(dimension: number): void {
    this.activeDimension.set(dimension);
  }

  currentRows(): EditorRow[] {
    return this.rows()[this.currentDimension()] ?? [];
  }

  /** Variables de la dimensión que se edita (el editor coloca solo estas). */
  currentVariables(): RecipeTemplateVariable[] {
    return this.variables().filter(
      (variable) => variable.config.dimension === this.currentDimension(),
    );
  }

  onRowsChange(rows: EditorRow[]): void {
    const dimension = this.currentDimension();
    this.rows.update((current) => ({ ...current, [dimension]: rows }));
    this.clearServerErrors();
  }

  dimensionName(dimension: number): string {
    return this.dimensionDrafts()[dimension]?.name ?? defaultDimensionName(dimension);
  }

  dimensionTitleVariable(dimension: number): string | null {
    return this.dimensionDrafts()[dimension]?.titleVariable ?? null;
  }

  /** Variables que pueden dar título a las subrecetas: visibles, de la dimensión y sin condiciones. */
  titleCandidates(dimension: number): RecipeTemplateVariable[] {
    return this.variables().filter(
      (variable) =>
        variable.config.dimension === dimension &&
        isVisibleMode(variable.config.mode) &&
        !variable.config.conditionGroups?.length,
    );
  }

  onDimensionName(dimension: number, event: Event): void {
    const name = (event.target as HTMLInputElement).value;
    this.updateDraft(dimension, { name });
  }

  onDimensionTitle(dimension: number, event: Event): void {
    const value = (event.target as HTMLSelectElement).value;
    this.updateDraft(dimension, { titleVariable: value === '' ? null : value });
  }

  private updateDraft(
    dimension: number,
    changes: Partial<{ name: string; titleVariable: string | null }>,
  ): void {
    this.dimensionDrafts.update((drafts) => ({
      ...drafts,
      [dimension]: {
        name: drafts[dimension]?.name ?? defaultDimensionName(dimension),
        titleVariable: drafts[dimension]?.titleVariable ?? null,
        ...changes,
      },
    }));
    this.clearServerErrors();
  }

  // --- Vista previa ---

  selectDevice(device: RecipeLayoutDevice): void {
    this.device.set(device);
  }

  /** En la vista previa no se pide confirmación: bajar el bucle quita las últimas al momento. */
  onPreviewValue(change: TreeValueChange): void {
    const model = this.previewModel();
    let root = setNodeValue(
      model,
      this.previewRoot(),
      change.path,
      change.variable.signalVariableName,
      change.value,
    );
    const state = flattenTree(model, root).find(
      (candidate) => candidate.path.join('.') === change.path.join('.'),
    );
    const count = state?.evaluation.repeat?.count ?? null;
    if (count !== null && (state?.node.subrecipes.length ?? 0) > count) {
      root = trimSubrecipes(root, change.path, count);
    }
    this.previewRoot.set(root);
  }

  onPreviewTrim(request: { path: RecipePath; count: number }): void {
    this.previewRoot.set(trimSubrecipes(this.previewRoot(), request.path, request.count));
  }

  onPreviewCopy(path: RecipePath): void {
    this.previewRoot.set(copyPrevious(this.previewRoot(), path));
  }

  // --- Avisos ---

  staleMessages(): string[] {
    return (this.template()?.staleConfig ?? []).map(staleConfigMessage);
  }

  removedText(): string {
    return (this.template()?.removedVariables ?? []).join(', ');
  }

  // --- Guardar ---

  save(): void {
    this.submitted.set(true);
    this.serverErrors.set(null);
    this.formError.set(null);
    const errors = validateTemplateDraft(this.variables(), this.rows(), this.dimensionDrafts());
    if (variableErrorCount(errors) > 0 || layoutErrorCount(errors) > 0) {
      this.showFirstError(errors);
      return;
    }
    this.saving.set(true);
    this.api.impact(this.machineId, this.request()).subscribe({
      next: (impact) => {
        if (impact.recipesBecomingIncomplete > 0) {
          this.saving.set(false);
          this.pendingImpact.set(impact);
          return;
        }
        this.persist();
      },
      error: (error: ApiError) => this.handleSaveError(error),
    });
  }

  impactText(impact: RecipeTemplateImpact): string {
    return impactMessage(impact);
  }

  confirmImpact(): void {
    this.pendingImpact.set(null);
    this.saving.set(true);
    this.persist();
  }

  cancelImpact(): void {
    this.pendingImpact.set(null);
  }

  reloadAfterConflict(): void {
    this.conflictOpen.set(false);
    this.load();
  }

  keepEditing(): void {
    this.conflictOpen.set(false);
  }

  private persist(): void {
    const version = this.template()?.version ?? 0;
    this.api.save(this.machineId, { ...this.request(), version }).subscribe({
      next: (template) => {
        this.saving.set(false);
        this.applyTemplate(template);
        this.toasts.show({ type: 'success', message: 'Receta base guardada.' });
      },
      error: (error: ApiError) => this.handleSaveError(error),
    });
  }

  private handleSaveError(error: ApiError): void {
    this.saving.set(false);
    if (error.code === 'RECIPE_TEMPLATE_MODIFIED') {
      this.conflictOpen.set(true);
      return;
    }
    if (error.code === 'INVALID_RECIPE_TEMPLATE' && Array.isArray(error.details)) {
      const errors = mapServerIssues(error.details as RecipeTemplateIssue[], this.rows());
      this.serverErrors.set(errors);
      this.showFirstError(errors);
    }
    this.formError.set(templateErrorMessage(error));
  }

  /** Abre la pestaña con el primer error y lleva el foco a él (desplegando su variable si hace falta). */
  private showFirstError(errors: TemplateErrors): void {
    const tab: Tab = variableErrorCount(errors) > 0 ? 'variables' : 'layout';
    this.activeTab.set(tab);
    if (tab === 'variables') {
      this.filter.set('');
      this.modeFilter.set('ALL');
      this.dimensionFilter.set('ALL');
    } else {
      const dimension = this.layoutDimensions().find(
        (candidate) => this.dimensionErrorCount(candidate) > 0,
      );
      if (dimension !== undefined) {
        this.activeDimension.set(dimension);
      }
    }
    setTimeout(() => {
      const root = this.host.nativeElement;
      const target =
        root.querySelector<HTMLElement>('[aria-invalid="true"]') ??
        root.querySelector<HTMLElement>('.template-variable--invalid button[aria-expanded]') ??
        root.querySelector<HTMLElement>('.layout-editor__row--invalid');
      target?.focus();
    });
  }

  private clearServerErrors(): void {
    if (this.serverErrors()) {
      this.serverErrors.set(null);
    }
  }

  private load(): void {
    this.loading.set(true);
    this.loadError.set(null);
    this.api.get(this.machineId).subscribe({
      next: (template) => {
        this.applyTemplate(template);
        this.loading.set(false);
      },
      error: (error: ApiError) => {
        this.loading.set(false);
        this.loadError.set(templateErrorMessage(error));
      },
    });
  }

  private applyTemplate(template: RecipeTemplate): void {
    this.template.set(template);
    this.variables.set(template.variables.map(withDimensionDefaults));
    const rows = toDimensionRows(template.layouts ?? []);
    this.rows.set({ [1]: [], ...rows });
    this.dimensionDrafts.set(toDimensionDrafts(template.dimensions ?? []));
    this.activeDimension.set(1);
    this.clearSelection();
    this.submitted.set(false);
    this.serverErrors.set(null);
    this.formError.set(null);
    this.savedSnapshot = this.snapshot();
  }

  private request() {
    return toTemplateRequest(this.variables(), this.rows(), this.dimensionDrafts());
  }

  private snapshot(): string {
    return JSON.stringify(this.request());
  }

  labelOf(variable: RecipeTemplateVariable): string {
    return variableLabel({
      signalVariableName: variable.signalVariableName,
      label: variable.config.label,
    });
  }
}

function normalize(text: string): string {
  return text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim();
}
