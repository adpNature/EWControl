import { Component, EventEmitter, Input, Output } from '@angular/core';
import { RecipeValueFieldComponent } from '../../../recipes/components/recipe-value-field/recipe-value-field.component';
import {
  ConditionGroup,
  ConditionOperator,
  RecipeCondition,
  RecipeTemplateVariable,
} from '../../../recipes/entities/recipe-template.model';
import { RecipeValue, RecipeVariable } from '../../../recipes/entities/recipe.model';
import {
  MAX_CONDITION_GROUPS,
  MAX_CONDITIONS_PER_GROUP,
  OPERATOR_LABELS,
  conditionsSummary,
  initialConditionValue,
  isListOperator,
  operatorsFor,
} from '../../../recipes/use-cases/recipe-conditions';
import { formatRecipeValue, variableLabel } from '../../../recipes/use-cases/recipe-rules';
import { previewVariable } from '../../../recipes/use-cases/recipe-template-rules';

/**
 * «Mostrar solo si…» (docs/specs/27-dimensiones-subrecetas.md, "Pestaña
 * Variables"): los grupos de condiciones de una variable o de una selección.
 * Dentro de un grupo las condiciones se unen con «y»; entre grupos, con «o».
 * Cada condición elige una variable permitida, un operador que aplica a su tipo
 * y un valor con el control de ese tipo. Debajo, un resumen en lenguaje natural
 * en una región `aria-live`. No guarda nada: emite los grupos cambiados.
 */
@Component({
  selector: 'app-recipe-condition-editor',
  standalone: true,
  imports: [RecipeValueFieldComponent],
  templateUrl: './recipe-condition-editor.component.html',
  styleUrl: './recipe-condition-editor.component.scss',
})
export class RecipeConditionEditorComponent {
  @Input() groups: ConditionGroup[] | null = null;
  /** Variables que puede usar una condición. */
  @Input({ required: true }) candidates: RecipeTemplateVariable[] = [];
  /** Todas las variables, para nombrar las referidas aunque ya no sean candidatas. */
  @Input({ required: true }) variables: RecipeTemplateVariable[] = [];
  /** Nota junto a una candidata (p. ej. «no la admiten 2»), por nombre. */
  @Input() candidateNotes: Readonly<Record<string, string>> = {};
  /** Errores por condición (`grupo.condición`). */
  @Input() errors: Readonly<Record<string, string>> | undefined;
  @Input() idPrefix = 'conditions';
  /** Texto de la leyenda («Mostrar solo si…»). */
  @Input() legend = 'Mostrar solo si…';

  @Output() groupsChange = new EventEmitter<ConditionGroup[] | null>();

  readonly maxGroups = MAX_CONDITION_GROUPS;
  readonly maxConditions = MAX_CONDITIONS_PER_GROUP;

  get current(): ConditionGroup[] {
    return this.groups ?? [];
  }

  get summary(): string {
    return conditionsSummary(this.current, this.rulesByName());
  }

  private rulesByName(): Map<string, RecipeVariable> {
    return new Map(
      this.variables.map((variable) => [variable.signalVariableName, previewVariable(variable)]),
    );
  }

  rulesOf(name: string): RecipeVariable | undefined {
    return this.rulesByName().get(name);
  }

  labelOf(variable: RecipeTemplateVariable): string {
    return variableLabel({
      signalVariableName: variable.signalVariableName,
      label: variable.config.label,
    });
  }

  isCandidate(name: string): boolean {
    return this.candidates.some((candidate) => candidate.signalVariableName === name);
  }

  operatorsOf(condition: RecipeCondition): ConditionOperator[] {
    const rules = this.rulesOf(condition.signalVariableName);
    return rules ? operatorsFor(rules) : [condition.operator];
  }

  operatorLabel(operator: ConditionOperator): string {
    return OPERATOR_LABELS.get(operator) ?? operator;
  }

  isList(condition: RecipeCondition): boolean {
    return isListOperator(condition.operator);
  }

  /** Opciones marcables de una condición «es uno de» (Boolean o desplegable). */
  listChoices(condition: RecipeCondition): { value: RecipeValue; label: string }[] | null {
    const rules = this.rulesOf(condition.signalVariableName);
    if (!rules) {
      return null;
    }
    if (rules.dataType === 'Boolean') {
      return [false, true].map((value) => ({ value, label: formatRecipeValue(rules, value) }));
    }
    return rules.options?.length
      ? rules.options.map((option) => ({ value: option.value, label: option.label }))
      : null;
  }

  isChecked(condition: RecipeCondition, value: RecipeValue): boolean {
    return Array.isArray(condition.value) && condition.value.includes(value);
  }

  listText(condition: RecipeCondition): string {
    return Array.isArray(condition.value) ? condition.value.join(', ') : '';
  }

  /** Control del valor con las reglas de la variable referida. */
  valueVariable(condition: RecipeCondition): RecipeVariable | null {
    const rules = this.rulesOf(condition.signalVariableName);
    return rules
      ? {
          ...rules,
          mode: 'EDITABLE',
          label: 'Valor',
          helpText: null,
          comment: null,
          defaultValue: null,
          fixedValue: null,
        }
      : null;
  }

  singleValue(condition: RecipeCondition): RecipeValue | null {
    return Array.isArray(condition.value) ? null : condition.value;
  }

  error(group: number, condition: number): string | null {
    return this.errors?.[`${group}.${condition}`] ?? null;
  }

  id(...parts: (string | number)[]): string {
    return [this.idPrefix, ...parts].join('-');
  }

  // --- Cambios ---

  addCondition(groupIndex: number): void {
    const condition = this.newCondition();
    if (!condition) {
      return;
    }
    this.emit(
      this.current.map((group, index) =>
        index === groupIndex ? { conditions: [...group.conditions, condition] } : group,
      ),
    );
  }

  addGroup(): void {
    const condition = this.newCondition();
    if (condition) {
      this.emit([...this.current, { conditions: [condition] }]);
    }
  }

  removeCondition(groupIndex: number, conditionIndex: number): void {
    this.emit(
      this.current
        .map((group, index) =>
          index === groupIndex
            ? {
                conditions: group.conditions.filter(
                  (condition, position) => position !== conditionIndex,
                ),
              }
            : group,
        )
        .filter((group) => group.conditions.length > 0),
    );
  }

  removeGroup(groupIndex: number): void {
    this.emit(this.current.filter((group, index) => index !== groupIndex));
  }

  onVariable(groupIndex: number, conditionIndex: number, event: Event): void {
    const name = (event.target as HTMLSelectElement).value;
    const rules = this.rulesOf(name);
    if (!rules) {
      return;
    }
    const previous = this.current[groupIndex].conditions[conditionIndex];
    const operators = operatorsFor(rules);
    const operator = operators.includes(previous.operator) ? previous.operator : operators[0];
    this.updateCondition(groupIndex, conditionIndex, {
      signalVariableName: name,
      operator,
      value: initialConditionValue(rules, operator),
    });
  }

  onOperator(groupIndex: number, conditionIndex: number, event: Event): void {
    const operator = (event.target as HTMLSelectElement).value as ConditionOperator;
    const previous = this.current[groupIndex].conditions[conditionIndex];
    const wasList = Array.isArray(previous.value);
    let value = previous.value;
    if (isListOperator(operator) && !wasList) {
      value = [previous.value as RecipeValue];
    } else if (!isListOperator(operator) && wasList) {
      const rules = this.rulesOf(previous.signalVariableName);
      value =
        (previous.value as RecipeValue[])[0] ??
        (rules ? initialConditionValue(rules, operator) : '');
    }
    this.updateCondition(groupIndex, conditionIndex, { operator, value });
  }

  onSingleValue(groupIndex: number, conditionIndex: number, value: RecipeValue | null): void {
    this.updateCondition(groupIndex, conditionIndex, { value: value ?? Number.NaN });
  }

  onToggleChoice(groupIndex: number, conditionIndex: number, value: RecipeValue): void {
    const condition = this.current[groupIndex].conditions[conditionIndex];
    const list = Array.isArray(condition.value) ? condition.value : [];
    this.updateCondition(groupIndex, conditionIndex, {
      value: list.includes(value) ? list.filter((item) => item !== value) : [...list, value],
    });
  }

  onListText(groupIndex: number, conditionIndex: number, event: Event): void {
    const condition = this.current[groupIndex].conditions[conditionIndex];
    const rules = this.rulesOf(condition.signalVariableName);
    const parts = (event.target as HTMLInputElement).value
      .split(',')
      .map((part) => part.trim())
      .filter((part) => part !== '');
    const numeric = rules && rules.dataType !== 'String';
    this.updateCondition(groupIndex, conditionIndex, {
      value: parts.map((part) => (numeric ? Number(part.replace(',', '.')) : part)),
    });
  }

  private updateCondition(
    groupIndex: number,
    conditionIndex: number,
    changes: Partial<RecipeCondition>,
  ): void {
    this.emit(
      this.current.map((group, index) =>
        index === groupIndex
          ? {
              conditions: group.conditions.map((condition, position) =>
                position === conditionIndex ? { ...condition, ...changes } : condition,
              ),
            }
          : group,
      ),
    );
  }

  private newCondition(): RecipeCondition | null {
    const first = this.candidates[0];
    if (!first) {
      return null;
    }
    const rules = previewVariable(first);
    const operator = operatorsFor(rules)[0];
    return {
      signalVariableName: first.signalVariableName,
      operator,
      value: initialConditionValue(rules, operator),
    };
  }

  private emit(groups: ConditionGroup[]): void {
    this.groupsChange.emit(groups.length > 0 ? groups : null);
  }
}
