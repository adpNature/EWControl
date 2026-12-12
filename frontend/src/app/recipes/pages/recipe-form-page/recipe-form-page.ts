import { NgTemplateOutlet } from '@angular/common';
import { Component, ElementRef, OnInit, computed, inject, signal, viewChild } from '@angular/core';
import { FormControl, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { forkJoin, of } from 'rxjs';
import { ApiError } from '../../../core/http/api-error.model';
import { LocalStorageService } from '../../../core/storage/local-storage.service';
import { ConfirmDialogComponent } from '../../../shared/ui/confirm-dialog/confirm-dialog.component';
import { InputComponent } from '../../../shared/ui/input/input.component';
import { ToastService } from '../../../shared/ui/toast/toast.service';
import { RecipesApiService } from '../../adapters/recipes-api.service';
import {
  RecipeTreeFormComponent,
  TreeValueChange,
} from '../../components/recipe-tree-form/recipe-tree-form.component';
import {
  EffectiveRecipeNode,
  EffectiveRecipeValue,
  IgnoredRecipeValue,
  MissingRecipeVariable,
  Recipe,
  RecipePath,
  RecipeValueEntry,
  RecipeValueIssue,
  StaleRecipeValue,
} from '../../entities/recipe.model';
import {
  MAX_RECIPE_DESCRIPTION_LENGTH,
  MAX_RECIPE_TITLE_LENGTH,
  RECIPE_CATEGORY_NAME,
  copyTitle,
  formatRecipeValue,
  recipeErrorMessage,
  staleValueMessage,
  variableLabel,
} from '../../use-cases/recipe-rules';
import {
  DraftNode,
  MAX_SUBRECIPES,
  RecipeFormModel,
  copyPrevious,
  countMismatch,
  countSubrecipes,
  dimensionInfo,
  draftFromRecipe,
  firstErrorPath,
  flattenTree,
  hasValues,
  issueKey,
  mapValueIssues,
  nodeAt,
  pathKey,
  setNodeValue,
  toFormModel,
  toRecipeNode,
  trimSubrecipes,
} from '../../use-cases/recipe-tree';
import { HasUnsavedChanges } from '../../use-cases/unsaved-recipe-changes.guard';
import { SELECTED_MACHINE_KEY } from '../recipes-page/recipes-page';

/** Confirmación pendiente: descartar subrecetas o sobrescribir una con la anterior. */
type PendingConfirm =
  | {
      kind: 'trim';
      path: RecipePath;
      count: number;
      message: string;
      /** Valor del bucle antes del cambio, para volver a él si se cancela. */
      revert: { name: string; value: TreeValueChange['value'] } | null;
    }
  | { kind: 'copy'; path: RecipePath; message: string };

/**
 * docs/specs/25-recetas.md, "Crear y editar" y "Duplicar": formulario con
 * título, descripción y un valor obligatorio para cada variable editable. La
 * spec 26 lo pinta según la disposición de la receta base y la spec 27 le
 * añade subrecetas: cada dimensión repetida con su paginador, condiciones que
 * muestran u ocultan variables en vivo y bucles que crean o descartan
 * subrecetas. La misma página sirve para crear, duplicar (`?duplicar=<id>`) y
 * editar. Valida en el cliente y el Backend revalida.
 */
@Component({
  selector: 'app-recipe-form-page',
  standalone: true,
  host: { ['(focusout)']: 'flushDeferredTrim()' },
  imports: [
    ReactiveFormsModule,
    NgTemplateOutlet,
    RouterLink,
    InputComponent,
    RecipeTreeFormComponent,
    ConfirmDialogComponent,
  ],
  templateUrl: './recipe-form-page.html',
  styleUrl: './recipe-form-page.scss',
})
export class RecipeFormPage implements OnInit, HasUnsavedChanges {
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly recipesApi = inject(RecipesApiService);
  private readonly toasts = inject(ToastService);
  private readonly storage = inject(LocalStorageService);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly treeForm = viewChild(RecipeTreeFormComponent);

  readonly machineId = this.route.snapshot.paramMap.get('machineId')!;
  readonly recipeId = this.route.snapshot.paramMap.get('recipeId');
  private readonly duplicateFromId = this.route.snapshot.queryParamMap.get('duplicar');

  readonly categoryName = RECIPE_CATEGORY_NAME;
  readonly form = new FormGroup({
    title: new FormControl('', {
      nonNullable: true,
      validators: [
        Validators.required,
        Validators.pattern(/\S/),
        Validators.maxLength(MAX_RECIPE_TITLE_LENGTH),
      ],
    }),
    description: new FormControl('', {
      nonNullable: true,
      validators: [Validators.maxLength(MAX_RECIPE_DESCRIPTION_LENGTH)],
    }),
  });

  readonly loading = signal(true);
  readonly loadError = signal<string | null>(null);
  readonly model = signal<RecipeFormModel | null>(null);
  readonly root = signal<DraftNode | null>(null);
  readonly hiddenCount = signal(0);
  readonly filter = signal('');
  readonly submitted = signal(false);
  readonly submitting = signal(false);
  readonly formError = signal<string | null>(null);
  readonly titleServerError = signal<string | null>(null);
  /** Errores devueltos por el Backend por `issueKey`, hasta que se cambie su valor. */
  readonly serverIssues = signal<Record<string, string>>({});
  readonly staleValues = signal<StaleRecipeValue[]>([]);
  readonly missingVariables = signal<MissingRecipeVariable[]>([]);
  readonly ignoredValues = signal<IgnoredRecipeValue[]>([]);
  readonly effectiveValues = signal<EffectiveRecipeNode | null>(null);
  readonly conflictOpen = signal(false);
  readonly pendingConfirm = signal<PendingConfirm | null>(null);
  /**
   * Bajada del bucle a medio escribir: se pregunta al salir del campo, no en
   * cada pulsación (al escribir «10» sobre 2, el «1» no debe pedir descartar).
   */
  private deferredTrim: {
    path: RecipePath;
    name: string;
    expected: number;
    actual: number;
  } | null = null;

  private version = 1;
  private savedSnapshot = '';
  private saved = false;

  readonly isEditMode = this.recipeId !== null;

  /** Nodos del árbol evaluados (visibilidad y errores), la raíz primero. */
  readonly states = computed(() => {
    const model = this.model();
    const root = this.root();
    return model && root ? flattenTree(model, root) : [];
  });

  readonly variableCount = computed(() => this.model()?.variables.length ?? 0);

  /** Editables visibles de toda la receta, y cuántas tienen un valor válido. */
  readonly totalCount = computed(() =>
    this.states().reduce((total, state) => total + Object.keys(state.errors).length, 0),
  );
  readonly filledCount = computed(() =>
    this.states().reduce(
      (total, state) =>
        total + Object.values(state.errors).filter((error) => error === null).length,
      0,
    ),
  );

  /** Títulos de las subrecetas actuales, por ruta (para los avisos). */
  readonly titles = computed(
    () => new Map(this.states().map((state) => [pathKey(state.path), state.title])),
  );

  ngOnInit(): void {
    const sourceId = this.recipeId ?? this.duplicateFromId;
    forkJoin({
      variableSet: this.recipesApi.variables(this.machineId),
      source: sourceId ? this.recipesApi.get(this.machineId, sourceId) : of(null),
    }).subscribe({
      next: ({ variableSet, source }) => {
        this.model.set(toFormModel(variableSet));
        this.hiddenCount.set(variableSet.hiddenCount ?? 0);
        this.applySource(source);
        this.loading.set(false);
      },
      error: (error: ApiError) => {
        this.loading.set(false);
        this.loadError.set(recipeErrorMessage(error));
      },
    });
  }

  hasUnsavedChanges(): boolean {
    return !this.saved && !this.loading() && this.snapshot() !== this.savedSnapshot;
  }

  titleError(): string | null {
    if (this.titleServerError()) {
      return this.titleServerError();
    }
    const control = this.form.controls.title;
    if (!(control.touched || this.submitted()) || control.valid) {
      return null;
    }
    return control.hasError('maxlength')
      ? `Máximo ${MAX_RECIPE_TITLE_LENGTH} caracteres.`
      : 'El título es obligatorio.';
  }

  descriptionError(): string | null {
    const control = this.form.controls.description;
    return (control.touched || this.submitted()) && control.invalid
      ? `Máximo ${MAX_RECIPE_DESCRIPTION_LENGTH} caracteres.`
      : null;
  }

  /** Etiqueta visible de una variable por su nombre. */
  labelOf(signalVariableName: string): string {
    const variable = this.model()?.variables.find(
      (candidate) => candidate.signalVariableName === signalVariableName,
    );
    return variable ? variableLabel(variable) : signalVariableName;
  }

  /** «Bobinado 2» de una ruta guardada, o vacío en la raíz. */
  placeOf(path: RecipePath | undefined): string {
    if (!path || path.length === 0) {
      return '';
    }
    return (
      this.titles().get(pathKey(path)) ?? `Subreceta ${path.map((index) => index + 1).join('.')}`
    );
  }

  /** Valor legible con los textos y la unidad de la variable, si es visible. */
  formatValue(entry: RecipeValueEntry): string {
    const variable = this.model()?.variables.find(
      (candidate) => candidate.signalVariableName === entry.signalVariableName,
    );
    return variable ? formatRecipeValue(variable, entry.value) : formatRecipeValue({}, entry.value);
  }

  sourceLabel(entry: EffectiveRecipeValue): string {
    if (entry.source === 'FIXED') {
      return 'Valor fijo';
    }
    return entry.source === 'WHEN_HIDDEN' ? 'Valor cuando está oculta' : 'Receta';
  }

  /** Problemas de la receta guardada agrupados por subreceta, en orden del árbol. */
  noticeGroups(): { path: RecipePath; place: string; items: string[] }[] {
    const groups = new Map<string, { path: RecipePath; place: string; items: string[] }>();
    const add = (path: RecipePath = [], text: string) => {
      const key = pathKey(path);
      const group = groups.get(key) ?? { path, place: this.placeOf(path), items: [] };
      group.items.push(text);
      groups.set(key, group);
    };
    for (const missing of this.missingVariables()) {
      add(missing.path, `${this.labelOf(missing.signalVariableName)}: sin valor.`);
    }
    for (const stale of this.staleValues()) {
      add(stale.path, this.staleMessage(stale));
    }
    for (const ignored of this.ignoredValues()) {
      add(
        ignored.path,
        ignored.reason === 'HIDDEN_BY_CONDITION'
          ? `${ignored.signalVariableName}: está oculta por sus condiciones y se quitará al guardar.`
          : `${ignored.signalVariableName}: ya no es editable (tiene un valor fijo o está oculta) y se quitará al guardar.`,
      );
    }
    return [...groups.values()].sort((a, b) => comparePaths(a.path, b.path));
  }

  staleMessage(stale: StaleRecipeValue): string {
    if (stale.reason === 'SUBRECIPE_COUNT_MISMATCH') {
      return `${this.labelOf(stale.signalVariableName)}: pide ${stale.expected} y hay ${stale.actual}.`;
    }
    return staleValueMessage(stale);
  }

  goTo(path: RecipePath): void {
    this.filter.set('');
    this.treeForm()?.openPath(path);
    this.focusFirstInvalid(path);
  }

  onFilterInput(event: Event): void {
    this.filter.set((event.target as HTMLInputElement).value);
  }

  onTitleInput(): void {
    this.titleServerError.set(null);
  }

  // --- Cambios en el árbol ---

  onValueChange(change: TreeValueChange): void {
    const model = this.model();
    const root = this.root();
    if (!model || !root) {
      return;
    }
    const name = change.variable.signalVariableName;
    const next = setNodeValue(model, root, change.path, name, change.value);
    this.root.set(next);
    this.clearIssue(change.path, name);
    const repeat = dimensionInfo(model, change.path.length + 1)?.repeatVariable;
    if (repeat === name) {
      const state = flattenTree(model, next).find(
        (candidate) => pathKey(candidate.path) === pathKey(change.path),
      );
      const mismatch = state ? countMismatch(state) : null;
      this.deferredTrim =
        mismatch && mismatch.expected < mismatch.actual
          ? { path: change.path, name, ...mismatch }
          : null;
    }
  }

  /**
   * Al salir del campo del bucle (o al guardar), pide confirmar la bajada
   * pendiente. Si cancela, el bucle vuelve al número de subrecetas que hay
   * (no a la pulsación anterior, que al escribir puede ser un campo vacío).
   * Devuelve `true` si ha abierto el diálogo.
   */
  flushDeferredTrim(): boolean {
    const pending = this.deferredTrim;
    this.deferredTrim = null;
    if (!pending || this.pendingConfirm()) {
      return false;
    }
    this.askTrim(pending.path, pending.expected, pending.actual, {
      name: pending.name,
      value: pending.actual,
    });
    return true;
  }

  onTrimRequest(request: { path: RecipePath; count: number }): void {
    const node = this.root() ? nodeAt(this.root()!, request.path) : undefined;
    if (node) {
      this.askTrim(request.path, request.count, node.subrecipes.length, null);
    }
  }

  onCopyPrevious(path: RecipePath): void {
    const root = this.root();
    const node = root ? nodeAt(root, path) : undefined;
    if (!root || !node) {
      return;
    }
    if (hasValues(node)) {
      this.pendingConfirm.set({
        kind: 'copy',
        path,
        message: `«${this.placeOf(path)}» ya tiene valores. Se sustituirán por los de la anterior, con lo que contiene.`,
      });
      return;
    }
    this.root.set(copyPrevious(root, path));
  }

  confirmPending(): void {
    const pending = this.pendingConfirm();
    const root = this.root();
    this.pendingConfirm.set(null);
    if (!pending || !root) {
      return;
    }
    this.root.set(
      pending.kind === 'trim'
        ? trimSubrecipes(root, pending.path, pending.count)
        : copyPrevious(root, pending.path),
    );
  }

  cancelPending(): void {
    const pending = this.pendingConfirm();
    this.pendingConfirm.set(null);
    const model = this.model();
    const root = this.root();
    if (pending?.kind === 'trim' && pending.revert && model && root) {
      this.root.set(
        setNodeValue(model, root, pending.path, pending.revert.name, pending.revert.value),
      );
    }
  }

  private askTrim(
    path: RecipePath,
    count: number,
    actual: number,
    revert: { name: string; value: TreeValueChange['value'] } | null,
  ): void {
    const model = this.model()!;
    const name = dimensionInfo(model, path.length + 2)?.name ?? 'Subreceta';
    const titles = Array.from(
      { length: actual - count },
      (entry, index) => `${name} ${count + index + 1}`,
    );
    const list =
      titles.length === 1 ? titles[0] : `${titles.slice(0, -1).join(', ')} y ${titles.at(-1)}`;
    this.pendingConfirm.set({
      kind: 'trim',
      path,
      count,
      revert,
      message: `Se descartará${titles.length === 1 ? '' : 'n'} ${list}, con lo que contiene${titles.length === 1 ? '' : 'n'}.`,
    });
  }

  private clearIssue(path: RecipePath, name: string): void {
    const key = issueKey(path, name);
    if (key in this.serverIssues()) {
      this.serverIssues.update((issues) => {
        const rest = { ...issues };
        delete rest[key];
        return rest;
      });
    }
  }

  // --- Guardar ---

  submit(): void {
    // Con una bajada del bucle sin confirmar, primero se decide eso.
    if (this.flushDeferredTrim() || this.pendingConfirm()) {
      return;
    }
    this.submitted.set(true);
    this.form.markAllAsTouched();
    this.formError.set(null);
    const model = this.model();
    const root = this.root();
    if (!model || !root) {
      return;
    }
    const errorPath = firstErrorPath(this.states(), {});
    if (countSubrecipes(root) > MAX_SUBRECIPES) {
      this.formError.set(`Una receta admite como mucho ${MAX_SUBRECIPES} subrecetas en total.`);
      return;
    }
    if (this.form.invalid || this.titleServerError() || errorPath) {
      this.focusFirstInvalid(errorPath);
      return;
    }
    const { title, description } = this.form.getRawValue();
    const tree = toRecipeNode(model, root);
    const request = {
      title: title.trim(),
      description: description.trim() ? description.trim() : null,
      values: tree.values,
      subrecipes: tree.subrecipes,
    };
    this.submitting.set(true);
    const request$ = this.recipeId
      ? this.recipesApi.update(this.machineId, this.recipeId, { ...request, version: this.version })
      : this.recipesApi.create(this.machineId, request);
    request$.subscribe({
      next: (recipe) => {
        this.submitting.set(false);
        this.saved = true;
        this.storage.setItem(SELECTED_MACHINE_KEY, this.machineId);
        this.toasts.show({ type: 'success', message: `Receta "${recipe.title}" guardada.` });
        this.router.navigate(['/recetas']);
      },
      error: (error: ApiError) => {
        this.submitting.set(false);
        this.handleSaveError(error);
      },
    });
  }

  /** «Recargar la receta»: descarta los cambios propios y carga la versión guardada. */
  reloadAfterConflict(): void {
    this.conflictOpen.set(false);
    if (!this.recipeId) {
      return;
    }
    this.recipesApi.get(this.machineId, this.recipeId).subscribe((recipe) => {
      this.submitted.set(false);
      this.serverIssues.set({});
      this.applySource(recipe);
    });
  }

  keepEditing(): void {
    this.conflictOpen.set(false);
  }

  private applySource(source: Recipe | null): void {
    const model = this.model()!;
    this.root.set(draftFromRecipe(model, source));
    if (source) {
      this.form.setValue({
        title: this.isEditMode ? source.title : copyTitle(source.title),
        description: source.description ?? '',
      });
      this.staleValues.set(source.staleValues);
      this.missingVariables.set(
        source.missingVariables.map((missing) =>
          typeof missing === 'string' ? { path: [], signalVariableName: missing } : missing,
        ),
      );
      this.ignoredValues.set(source.ignoredValues ?? []);
      this.effectiveValues.set(this.isEditMode ? (source.effectiveValues ?? null) : null);
      this.version = source.version;
    }
    this.savedSnapshot = this.snapshot();
  }

  private handleSaveError(error: ApiError): void {
    if (error.code === 'RECIPE_TITLE_TAKEN') {
      this.titleServerError.set(recipeErrorMessage(error));
      this.focusFirstInvalid(null);
      return;
    }
    if (error.code === 'RECIPE_MODIFIED') {
      this.conflictOpen.set(true);
      return;
    }
    if (error.code === 'INVALID_RECIPE_VALUES' && Array.isArray(error.details)) {
      const issues = error.details as RecipeValueIssue[];
      this.serverIssues.set(mapValueIssues(issues));
      this.focusFirstInvalid(firstErrorPath(this.states(), this.serverIssues()));
    }
    this.formError.set(recipeErrorMessage(error));
  }

  /** Abre la subreceta del primer error, quita el filtro y lleva el foco al primer campo con error. */
  private focusFirstInvalid(path: RecipePath | null): void {
    if (path) {
      this.filter.set('');
      this.treeForm()?.openPath(path);
    }
    setTimeout(() => {
      const target = this.host.nativeElement.querySelector<HTMLElement>('[aria-invalid="true"]');
      target?.focus();
    });
  }

  private snapshot(): string {
    const model = this.model();
    const root = this.root();
    return JSON.stringify({
      form: this.form.getRawValue(),
      values: model && root ? toRecipeNode(model, root) : null,
    });
  }
}

function comparePaths(a: RecipePath, b: RecipePath): number {
  for (let index = 0; index < Math.max(a.length, b.length); index += 1) {
    const difference = (a[index] ?? -1) - (b[index] ?? -1);
    if (difference !== 0) {
      return difference;
    }
  }
  return 0;
}
