import {
  ConditionGroup,
  ConditionOperator,
  ConditionValue,
  RecipeCondition,
} from '../entities/recipe-template.model';
import { RecipeValue, RecipeVariable } from '../entities/recipe.model';
import { formatRecipeValue, recipeValueError, variableLabel } from './recipe-rules';

/**
 * Condiciones de visibilidad (docs/specs/27-dimensiones-subrecetas.md,
 * "Condiciones"): espejo de las reglas del Backend para avisar antes de guardar
 * y para mostrar u ocultar variables en vivo. Son datos evaluados con funciones
 * puras: nunca se construyen ni se interpretan expresiones.
 */

export const MAX_CONDITION_GROUPS = 5;
export const MAX_CONDITIONS_PER_GROUP = 10;
export const MAX_CONDITION_LIST_VALUES = 50;

const INTEGER_TYPES = ['SByte', 'Byte', 'Int16', 'UInt16', 'Int32', 'UInt32'];
const NUMERIC_TYPES = [...INTEGER_TYPES, 'Float', 'Double'];
const LIST_OPERATORS: readonly ConditionOperator[] = ['IN', 'NOT_IN'];
const ORDER_OPERATORS: readonly ConditionOperator[] = ['GT', 'GTE', 'LT', 'LTE'];

export const OPERATOR_LABELS: ReadonlyMap<ConditionOperator, string> = new Map<
  ConditionOperator,
  string
>([
  ['EQUALS', 'es igual a'],
  ['NOT_EQUALS', 'es distinto de'],
  ['IN', 'es uno de'],
  ['NOT_IN', 'no es ninguno de'],
  ['GT', 'mayor que'],
  ['GTE', 'mayor o igual que'],
  ['LT', 'menor que'],
  ['LTE', 'menor o igual que'],
]);

/** `true` si el operador compara con una lista de valores. */
export function isListOperator(operator: ConditionOperator): boolean {
  return LIST_OPERATORS.includes(operator);
}

/**
 * Operadores que admite una condición sobre una variable: igual y distinto
 * siempre; «es uno de» en `Boolean`, `String` y enteros con opciones;
 * mayor/menor en números.
 */
export function operatorsFor(variable: Pick<RecipeVariable, 'dataType' | 'options'>) {
  const operators: ConditionOperator[] = ['EQUALS', 'NOT_EQUALS'];
  if (
    variable.dataType === 'Boolean' ||
    variable.dataType === 'String' ||
    (variable.options?.length ?? 0) > 0
  ) {
    operators.push(...LIST_OPERATORS);
  }
  if (NUMERIC_TYPES.includes(variable.dataType)) {
    operators.push(...ORDER_OPERATORS);
  }
  return operators;
}

export type ConditionIssue = 'OPERATOR_NOT_APPLICABLE' | 'INVALID_VALUE';

/**
 * Problema de una condición frente a las reglas de la variable a la que se
 * refiere, o `null` si vale: el operador aplica a su tipo y el valor (o cada
 * valor de la lista, de 1 a 50) es válido para esa variable.
 */
export function conditionIssue(
  condition: RecipeCondition,
  referenced: RecipeVariable,
): ConditionIssue | null {
  if (!operatorsFor(referenced).includes(condition.operator)) {
    return 'OPERATOR_NOT_APPLICABLE';
  }
  const { value } = condition;
  if (isListOperator(condition.operator)) {
    const valid =
      Array.isArray(value) &&
      value.length >= 1 &&
      value.length <= MAX_CONDITION_LIST_VALUES &&
      value.every((item) => recipeValueError(referenced, item) === null);
    return valid ? null : 'INVALID_VALUE';
  }
  if (Array.isArray(value) || recipeValueError(referenced, value) !== null) {
    return 'INVALID_VALUE';
  }
  return null;
}

/** `true` si el valor actual de la variable referida cumple la condición. */
export function conditionHolds(condition: RecipeCondition, current: RecipeValue): boolean {
  const { operator, value } = condition;
  switch (operator) {
    case 'EQUALS':
      return current === value;
    case 'NOT_EQUALS':
      return current !== value;
    case 'IN':
      return Array.isArray(value) && value.includes(current);
    case 'NOT_IN':
      return Array.isArray(value) && !value.includes(current);
    default:
      return compareNumbers(operator, current, value);
  }
}

function compareNumbers(
  operator: ConditionOperator,
  current: RecipeValue,
  value: ConditionValue,
): boolean {
  if (typeof current !== 'number' || typeof value !== 'number') {
    return false;
  }
  switch (operator) {
    case 'GT':
      return current > value;
    case 'GTE':
      return current >= value;
    case 'LT':
      return current < value;
    default:
      return current <= value;
  }
}

/** Se cumple algún grupo con todas sus condiciones (O entre grupos, Y dentro). Sin grupos, siempre. */
export function groupsHold(
  groups: readonly ConditionGroup[] | null | undefined,
  holds: (condition: RecipeCondition) => boolean,
): boolean {
  if (!groups || groups.length === 0) {
    return true;
  }
  return groups.some((group) => group.conditions.every(holds));
}

/** Variables a las que se refieren unos grupos, sin repetir. */
export function referencedVariables(
  groups: readonly ConditionGroup[] | null | undefined,
): string[] {
  return [
    ...new Set(
      (groups ?? []).flatMap((group) =>
        group.conditions.map((condition) => condition.signalVariableName),
      ),
    ),
  ];
}

/**
 * Primer ciclo entre condiciones como la lista de variables que lo recorren,
 * cerrándose en la primera (`['A', 'B', 'A']`), o `null` si no hay.
 */
export function findConditionCycle(
  dependencies: ReadonlyMap<string, readonly string[]>,
): string[] | null {
  const state = new Map<string, 'VISITING' | 'DONE'>();
  const stack: string[] = [];
  const visit = (name: string): string[] | null => {
    if (state.get(name) === 'DONE') {
      return null;
    }
    if (state.get(name) === 'VISITING') {
      return [...stack.slice(stack.indexOf(name)), name];
    }
    state.set(name, 'VISITING');
    stack.push(name);
    for (const next of dependencies.get(name) ?? []) {
      const cycle = visit(next);
      if (cycle) {
        return cycle;
      }
    }
    stack.pop();
    state.set(name, 'DONE');
    return null;
  };
  for (const name of dependencies.keys()) {
    const cycle = visit(name);
    if (cycle) {
      return cycle;
    }
  }
  return null;
}

/** Valor con el que empieza una condición nueva sobre una variable. */
export function initialConditionValue(
  variable: RecipeVariable,
  operator: ConditionOperator,
): ConditionValue {
  const first: RecipeValue =
    variable.dataType === 'Boolean'
      ? true
      : (variable.options?.[0]?.value ??
        (variable.dataType === 'String' ? '' : (variable.min ?? 0)));
  return isListOperator(operator) ? [first] : first;
}

/**
 * Una condición en lenguaje natural: «Piramidal está activado», «Tipo de
 * bobinado es B o C», «Espiras es mayor que 3».
 */
export function conditionText(
  condition: RecipeCondition,
  variables: ReadonlyMap<string, RecipeVariable>,
): string {
  const variable = variables.get(condition.signalVariableName);
  const label = variable ? variableLabel(variable) : condition.signalVariableName;
  const format = (value: RecipeValue) => {
    const text = variable ? formatRecipeValue(variable, value) : String(value);
    return typeof value === 'string' ? `«${text}»` : text;
  };
  const { operator, value } = condition;
  if (
    variable?.dataType === 'Boolean' &&
    !variable.booleanLabels &&
    typeof value === 'boolean' &&
    (operator === 'EQUALS' || operator === 'NOT_EQUALS')
  ) {
    const on = (operator === 'EQUALS') === value;
    return `${label} está ${on ? 'activado' : 'desactivado'}`;
  }
  const values = Array.isArray(value) ? value.map(format) : [format(value)];
  switch (operator) {
    case 'EQUALS':
      return `${label} es ${values[0]}`;
    case 'NOT_EQUALS':
      return `${label} no es ${values[0]}`;
    case 'IN':
      return `${label} es ${joinWith(values, 'o')}`;
    case 'NOT_IN':
      return values.length === 1
        ? `${label} no es ${values[0]}`
        : `${label} no es ni ${joinWith(values, 'ni')}`;
    default:
      return `${label} es ${OPERATOR_LABELS.get(operator)} ${values[0]}`;
  }
}

/**
 * Resumen de unos grupos en lenguaje natural: «Se ve si A y B, o si C».
 * Sin grupos: «Se ve siempre».
 */
export function conditionsSummary(
  groups: readonly ConditionGroup[] | null | undefined,
  variables: ReadonlyMap<string, RecipeVariable>,
): string {
  const parts = (groups ?? [])
    .filter((group) => group.conditions.length > 0)
    .map((group) =>
      group.conditions.map((condition) => conditionText(condition, variables)).join(' y '),
    );
  return parts.length === 0 ? 'Se ve siempre.' : `Se ve si ${parts.join(', o si ')}.`;
}

function joinWith(values: readonly string[], word: string): string {
  if (values.length <= 1) {
    return values[0] ?? '';
  }
  return `${values.slice(0, -1).join(', ')} ${word} ${values.at(-1)}`;
}
