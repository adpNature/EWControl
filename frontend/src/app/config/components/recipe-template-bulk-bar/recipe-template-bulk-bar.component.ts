import { Component, EventEmitter, Input, Output, signal } from '@angular/core';
import { RecipeValueFieldComponent } from '../../../recipes/components/recipe-value-field/recipe-value-field.component';
import {
  ConditionGroup,
  RecipeTemplateVariable,
  RecipeVariableMode,
} from '../../../recipes/entities/recipe-template.model';
import { RecipeValue, RecipeVariable } from '../../../recipes/entities/recipe.model';
import {
  BulkResult,
  bulkAddAlternative,
  bulkAddCondition,
  bulkClearConditions,
  bulkConditionCandidates,
  bulkReplaceConditions,
  bulkSetDimension,
  bulkSetMode,
  bulkSetValueWhenHidden,
  bulkSummary,
  sameDataType,
} from '../../../recipes/use-cases/recipe-template-bulk';
import {
  DIMENSION_NUMBERS,
  MODE_OPTIONS,
  previewVariable,
} from '../../../recipes/use-cases/recipe-template-rules';
import { RecipeConditionEditorComponent } from '../recipe-condition-editor/recipe-condition-editor.component';

/** Resultado de una acción de la barra, con su nombre para el toast. */
export interface BulkApplied {
  action: string;
  result: BulkResult;
}

type Panel = 'dimension' | 'mode' | 'conditions' | 'whenHidden';

/**
 * Barra de la selección múltiple de la pestaña «Variables»
 * (docs/specs/27-dimensiones-subrecetas.md, "Selección múltiple"): cambia a la
 * vez la dimensión, el modo, las condiciones y el valor cuando están ocultas de
 * las seleccionadas. Calcula el resultado con las funciones puras de
 * `recipe-template-bulk` y lo emite; la página lo aplica y ofrece «Deshacer».
 * Anuncia las seleccionadas y el resultado de cada acción en una región
 * `aria-live`. Solo usa controles nativos, así que se maneja entera con teclado.
 */
@Component({
  selector: 'app-recipe-template-bulk-bar',
  standalone: true,
  imports: [RecipeConditionEditorComponent, RecipeValueFieldComponent],
  templateUrl: './recipe-template-bulk-bar.component.html',
  styleUrl: './recipe-template-bulk-bar.component.scss',
})
export class RecipeTemplateBulkBarComponent {
  @Input({ required: true }) variables: RecipeTemplateVariable[] = [];
  @Input({ required: true }) selected: ReadonlySet<string> = new Set();
  /** Nombre de cada dimensión para el selector. */
  @Input() dimensionNames: Readonly<Record<number, string>> = {};
  /** Variables de título de alguna dimensión: no se pueden ocultar. */
  @Input() titleVariables: ReadonlySet<string> = new Set();

  @Output() applied = new EventEmitter<BulkApplied>();
  @Output() clearSelection = new EventEmitter<void>();

  readonly dimensionNumbers = DIMENSION_NUMBERS;
  readonly modeOptions = MODE_OPTIONS;

  readonly panel = signal<Panel | null>(null);
  readonly dimension = signal(1);
  readonly mode = signal<RecipeVariableMode>('EDITABLE');
  readonly groups = signal<ConditionGroup[] | null>(null);
  readonly whenHiddenKind = signal<'DEFAULT' | 'VALUE'>('DEFAULT');
  readonly commonValue = signal<RecipeValue | null>(null);
  /** Resultado de la última acción, anunciado en la región `aria-live`. */
  readonly summary = signal('');

  get count(): number {
    return this.selected.size;
  }

  get countText(): string {
    return this.count === 1 ? '1 seleccionada' : `${this.count} seleccionadas`;
  }

  togglePanel(panel: Panel): void {
    this.panel.update((current) => (current === panel ? null : panel));
  }

  dimensionOption(dimension: number): string {
    if (dimension === 1) {
      return '1 · Receta';
    }
    const name = this.dimensionNames[dimension]?.trim();
    return name ? `${dimension} · ${name}` : `${dimension}`;
  }

  onDimension(event: Event): void {
    this.dimension.set(Number((event.target as HTMLSelectElement).value));
  }

  onMode(event: Event): void {
    this.mode.set((event.target as HTMLSelectElement).value as RecipeVariableMode);
  }

  // --- Condiciones ---

  get conditionCandidates(): RecipeTemplateVariable[] {
    return bulkConditionCandidates(this.variables, this.selected).map((entry) => entry.variable);
  }

  /** «no la admiten 2» junto a las candidatas que no valen para todas. */
  get candidateNotes(): Record<string, string> {
    return Object.fromEntries(
      bulkConditionCandidates(this.variables, this.selected)
        .filter((entry) => entry.unsupported > 0)
        .map((entry) => [
          entry.variable.signalVariableName,
          entry.unsupported === 1 ? 'no la admite 1' : `no la admiten ${entry.unsupported}`,
        ]),
    );
  }

  get hasDraft(): boolean {
    return (this.groups()?.length ?? 0) > 0;
  }

  /** «Añadir condición» une con «y»: solo tiene sentido con una alternativa. */
  get canAddCondition(): boolean {
    return this.groups()?.length === 1;
  }

  // --- Valor cuando está oculta ---

  get commonType(): string | null {
    return sameDataType(this.variables, this.selected);
  }

  /** Control del valor común con las reglas de la primera seleccionada. */
  get commonVariable(): RecipeVariable | null {
    const first = this.variables.find((variable) => this.selected.has(variable.signalVariableName));
    if (!first || this.commonType === null) {
      return null;
    }
    return {
      ...previewVariable(first),
      mode: 'EDITABLE',
      label: 'Valor común',
      helpText: null,
      comment: null,
      defaultValue: null,
      fixedValue: null,
      min: null,
      max: null,
    };
  }

  onWhenHiddenKind(kind: 'DEFAULT' | 'VALUE'): void {
    this.whenHiddenKind.set(kind);
  }

  // --- Acciones ---

  applyDimension(): void {
    const dimension = this.dimension();
    this.emit(
      `Pasar a ${this.dimensionOption(dimension)}`,
      bulkSetDimension(this.variables, this.selected, dimension),
    );
  }

  applyMode(): void {
    const mode = this.mode();
    const label = this.modeOptions.find((option) => option.mode === mode)?.label ?? mode;
    this.emit(
      `Modo «${label}»`,
      bulkSetMode(this.variables, this.selected, mode, this.titleVariables),
    );
  }

  addCondition(): void {
    const groups = this.groups();
    if (groups?.length === 1) {
      this.emit(
        'Añadir condición',
        bulkAddCondition(this.variables, this.selected, groups[0].conditions),
      );
    }
  }

  addAlternative(): void {
    const groups = this.groups();
    if (groups?.length) {
      this.emit('Añadir alternativa', bulkAddAlternative(this.variables, this.selected, groups));
    }
  }

  replaceConditions(): void {
    const groups = this.groups();
    if (groups?.length) {
      this.emit(
        'Sustituir condiciones',
        bulkReplaceConditions(this.variables, this.selected, groups),
      );
    }
  }

  clearConditions(): void {
    this.emit('Quitar condiciones', bulkClearConditions(this.variables, this.selected));
  }

  applyWhenHidden(): void {
    const choice =
      this.whenHiddenKind() === 'DEFAULT'
        ? ({ kind: 'DEFAULT' } as const)
        : ({ kind: 'VALUE', value: this.commonValue() } as const);
    this.emit(
      'Valor cuando está oculta',
      bulkSetValueWhenHidden(this.variables, this.selected, choice),
    );
  }

  private emit(action: string, result: BulkResult): void {
    this.summary.set(`${action}. ${bulkSummary(result)}`);
    this.applied.emit({ action, result });
  }
}
