import { Component, EventEmitter, Input, Output, signal } from '@angular/core';
import { RecipeValueFieldComponent } from '../../../recipes/components/recipe-value-field/recipe-value-field.component';
import {
  ConditionGroup,
  RecipeConfigField,
  RecipeOption,
  RecipeTemplateVariable,
  RecipeVariableConfig,
  RecipeVariableMode,
} from '../../../recipes/entities/recipe-template.model';
import { RecipeValue, RecipeVariable } from '../../../recipes/entities/recipe.model';
import {
  DIMENSION_NUMBERS,
  FieldErrors,
  MAX_DIMENSIONS,
  MAX_REPEAT_COUNT,
  MIN_REPEAT_COUNT,
  MODE_OPTIONS,
  changeMode,
  dataTypeLabel,
  fieldApplies,
  isFixedMode,
  isVisibleMode,
  previewVariable,
} from '../../../recipes/use-cases/recipe-template-rules';
import { RecipeConditionEditorComponent } from '../recipe-condition-editor/recipe-condition-editor.component';

/**
 * Una variable en la pestaña «Variables» de la receta base
 * (docs/specs/26-receta-base.md): casilla de selección, selector de modo y de
 * dimensión, valor fijo cuando aplica y, desplegados, solo los ajustes que
 * aplican a su tipo y modo: entre ellos la variable de bucle, «Mostrar solo
 * si…» y «Valor cuando está oculta» (docs/specs/27-dimensiones-subrecetas.md). Tiene estado
 * (desplegada o no) y comportamiento, así que es un componente (regla 12.4).
 * No guarda nada: emite la variable cambiada y la página decide.
 */
@Component({
  selector: 'app-recipe-template-variable-row',
  standalone: true,
  imports: [RecipeValueFieldComponent, RecipeConditionEditorComponent],
  templateUrl: './recipe-template-variable-row.component.html',
  styleUrl: './recipe-template-variable-row.component.scss',
})
export class RecipeTemplateVariableRowComponent {
  @Input({ required: true }) variable!: RecipeTemplateVariable;
  /** Errores de esta variable, ya decididos por la página (solo cuando deben mostrarse). */
  @Input() errors: FieldErrors | undefined;
  /** Errores de cada condición (`grupo.condición`), ya decididos por la página. */
  @Input() conditionErrors: Readonly<Record<string, string>> | undefined;
  /** Variables que pueden usar sus condiciones. */
  @Input() candidates: RecipeTemplateVariable[] = [];
  /** Todas las variables de la receta base, para nombrar las de las condiciones. */
  @Input() allVariables: RecipeTemplateVariable[] = [];
  /** Nombre de cada dimensión para el selector («Bobinado»). */
  @Input() dimensionNames: Readonly<Record<number, string>> = {};
  @Input() selected = false;

  @Output() variableChange = new EventEmitter<RecipeTemplateVariable>();
  /** Casilla de selección pulsada; con Mayúsculas, la página selecciona el rango. */
  @Output() selectionToggle = new EventEmitter<{ shiftKey: boolean }>();

  readonly modeOptions = MODE_OPTIONS;
  readonly dimensionNumbers = DIMENSION_NUMBERS;
  readonly minRepeat = MIN_REPEAT_COUNT;
  readonly maxRepeat = MAX_REPEAT_COUNT;
  readonly expanded = signal(false);

  get name(): string {
    return this.variable.signalVariableName;
  }

  get config(): RecipeVariableConfig {
    return this.variable.config;
  }

  get typeLabel(): string {
    return dataTypeLabel(this.variable.dataType);
  }

  get isVisible(): boolean {
    return isVisibleMode(this.config.mode);
  }

  get isFixed(): boolean {
    return isFixedMode(this.config.mode);
  }

  get hasSuggestion(): boolean {
    return !!(this.variable.suggestedOptions || this.variable.suggestedBooleanLabels);
  }

  /** Hay ajustes que mostrar al desplegar (las ocultas no tienen ninguno). */
  get hasSettings(): boolean {
    return this.isVisible;
  }

  get conditionErrorCount(): number {
    return Object.keys(this.conditionErrors ?? {}).length;
  }

  get errorCount(): number {
    return Object.keys(this.errors ?? {}).length + this.conditionErrorCount;
  }

  get settingsErrorCount(): number {
    return (
      Object.keys(this.errors ?? {}).filter(
        (field) => field !== 'fixedValue' && field !== 'dimension',
      ).length + this.conditionErrorCount
    );
  }

  get dimension(): number {
    return this.config.dimension;
  }

  /** La dimensión 4 no tiene siguiente: no puede ser variable de bucle. */
  get canRepeat(): boolean {
    return this.applies('repeatsDimension') && this.dimension < MAX_DIMENSIONS;
  }

  get hasConditions(): boolean {
    return (this.config.conditionGroups?.length ?? 0) > 0;
  }

  dimensionOption(dimension: number): string {
    if (dimension === 1) {
      return '1 · Receta';
    }
    const name = this.dimensionNames[dimension]?.trim();
    return name ? `${dimension} · ${name}` : `${dimension}`;
  }

  get mappingText(): string | null {
    const { mappingMin, mappingMax } = this.variable;
    if (mappingMin === null && mappingMax === null) {
      return null;
    }
    return `Límites del mapeo: ${mappingMin ?? '—'} a ${mappingMax ?? '—'}.`;
  }

  applies(field: RecipeConfigField): boolean {
    return fieldApplies(field, this.variable.dataType, this.config.mode);
  }

  error(field: RecipeConfigField): string | null {
    return this.errors?.[field] ?? null;
  }

  id(part: string): string {
    return `template-${this.name}-${part}`;
  }

  describedBy(field: RecipeConfigField, hintId?: string): string | null {
    const ids = [
      ...(hintId ? [hintId] : []),
      ...(this.error(field) ? [this.id(`${field}-error`)] : []),
    ];
    return ids.length > 0 ? ids.join(' ') : null;
  }

  onSelect(event: MouseEvent): void {
    this.selectionToggle.emit({ shiftKey: event.shiftKey });
  }

  toggleExpanded(): void {
    this.expanded.update((value) => !value);
  }

  setMode(mode: RecipeVariableMode): void {
    if (mode !== this.config.mode) {
      this.variableChange.emit(changeMode(this.variable, mode));
    }
  }

  update(changes: Partial<RecipeVariableConfig>): void {
    this.variableChange.emit({
      ...this.variable,
      isUnconfigured: false,
      config: { ...this.config, ...changes },
    });
  }

  onDimension(event: Event): void {
    const dimension = Number((event.target as HTMLSelectElement).value);
    if (dimension !== this.dimension) {
      this.update({ dimension });
    }
  }

  onRepeats(event: Event): void {
    this.update({ repeatsDimension: (event.target as HTMLInputElement).checked });
  }

  /** Con condiciones nuevas, «Valor cuando está oculta» empieza con el valor por defecto. */
  onConditions(groups: ConditionGroup[] | null): void {
    const fixed = this.config.mode === 'FIXED_VISIBLE' ? this.config.fixedValue : null;
    this.update({
      conditionGroups: groups,
      valueWhenHidden: groups
        ? (this.config.valueWhenHidden ?? this.config.defaultValue ?? fixed)
        : null,
    });
  }

  onValueWhenHidden(value: RecipeValue | null): void {
    this.update({ valueWhenHidden: value });
  }

  onText(field: 'label' | 'helpText' | 'unit', event: Event): void {
    const value = (event.target as HTMLInputElement).value;
    this.update({ [field]: value === '' ? null : value });
  }

  onNumber(field: 'decimals' | 'min' | 'max' | 'minLength' | 'maxLength', event: Event): void {
    const raw = (event.target as HTMLInputElement).value.trim().replace(',', '.');
    this.update({ [field]: raw === '' ? null : Number(raw) });
  }

  /** Control de valor (por defecto o fijo) con las reglas efectivas de la variable. */
  valueVariable(kind: 'default' | 'fixed' | 'hidden'): RecipeVariable {
    const rules = previewVariable(this.variable);
    const labels = {
      default: 'Valor por defecto (opcional)',
      fixed: 'Valor fijo',
      hidden: 'Valor cuando está oculta',
    };
    return {
      ...rules,
      mode: 'EDITABLE',
      label: labels[kind],
      helpText: null,
      comment: null,
      defaultValue: null,
      fixedValue: null,
    };
  }

  onDefaultValue(value: RecipeValue | null): void {
    this.update({ defaultValue: value });
  }

  onFixedValue(value: RecipeValue | null): void {
    this.update({ fixedValue: value });
  }

  // --- Textos de Sí/No ---

  onBooleanLabel(which: 'falseLabel' | 'trueLabel', event: Event): void {
    const value = (event.target as HTMLInputElement).value;
    const current = this.config.booleanLabels ?? { falseLabel: '', trueLabel: '' };
    const next = { ...current, [which]: value };
    this.update({ booleanLabels: next.falseLabel || next.trueLabel ? next : null });
  }

  applySuggestedBooleanLabels(): void {
    this.update({ booleanLabels: this.variable.suggestedBooleanLabels });
  }

  // --- Opciones ---

  get options(): RecipeOption[] {
    return this.config.options ?? [];
  }

  addOption(): void {
    const values = this.options.map((option) => option.value);
    const next = values.length > 0 ? Math.max(...values) + 1 : 0;
    this.update({ options: [...this.options, { value: next, label: '' }] });
  }

  removeOption(index: number): void {
    const options = this.options.filter((option, position) => position !== index);
    this.update({ options: options.length > 0 ? options : null });
  }

  onOptionValue(index: number, event: Event): void {
    const raw = (event.target as HTMLInputElement).value.trim();
    this.updateOption(index, { value: raw === '' ? Number.NaN : Number(raw) });
  }

  onOptionLabel(index: number, event: Event): void {
    this.updateOption(index, { label: (event.target as HTMLInputElement).value });
  }

  applySuggestedOptions(): void {
    this.update({
      options: this.variable.suggestedOptions?.map((option) => ({ ...option })) ?? null,
    });
  }

  clearOptions(): void {
    this.update({ options: null });
  }

  private updateOption(index: number, changes: Partial<RecipeOption>): void {
    this.update({
      options: this.options.map((option, position) =>
        position === index ? { ...option, ...changes } : option,
      ),
    });
  }

  suggestionText(): string {
    const labels = this.variable.suggestedBooleanLabels;
    if (labels) {
      return `«${labels.falseLabel} / ${labels.trueLabel}»`;
    }
    return (this.variable.suggestedOptions ?? []).map((option) => option.label).join(' / ');
  }
}
