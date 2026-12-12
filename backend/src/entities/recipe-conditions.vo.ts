import { isNumericDataType } from './connection-config.vo';
import { type RecipeValue, recipeValueIssue, type RecipeValueRules } from './recipe.vo';

/**
 * Condiciones de visibilidad de la receta base (docs/specs/27-dimensiones-subrecetas.md,
 * "Condiciones"). Son datos (variable, operador de una lista cerrada y valor) que
 * se evalúan con funciones puras: nunca se construyen ni se interpretan expresiones.
 */

export const CONDITION_OPERATORS = [
  'EQUALS',
  'NOT_EQUALS',
  'IN',
  'NOT_IN',
  'GT',
  'GTE',
  'LT',
  'LTE',
] as const;
export type ConditionOperator = (typeof CONDITION_OPERATORS)[number];

export const MAX_CONDITION_GROUPS = 5;
export const MAX_CONDITIONS_PER_GROUP = 10;
export const MAX_CONDITION_LIST_VALUES = 50;

export type ConditionValue = RecipeValue | RecipeValue[];

export type RecipeCondition = {
  signalVariableName: string;
  operator: ConditionOperator;
  value: ConditionValue;
};

/** Un grupo se cumple si se cumplen todas sus condiciones (Y). */
export type ConditionGroup = { conditions: RecipeCondition[] };

const LIST_OPERATORS: readonly ConditionOperator[] = ['IN', 'NOT_IN'];
const ORDER_OPERATORS: readonly ConditionOperator[] = ['GT', 'GTE', 'LT', 'LTE'];

/**
 * Operadores que admite una condición sobre una variable con estas reglas: igual y
 * distinto siempre; «es uno de» en `Boolean`, `String` y enteros con opciones;
 * mayor/menor en números.
 */
export function operatorsFor(rules: RecipeValueRules): ConditionOperator[] {
  const operators: ConditionOperator[] = ['EQUALS', 'NOT_EQUALS'];
  const isList =
    rules.dataType === 'Boolean' || rules.dataType === 'String' || (rules.options?.length ?? 0) > 0;
  if (isList) {
    operators.push(...LIST_OPERATORS);
  }
  if (isNumericDataType(rules.dataType)) {
    operators.push(...ORDER_OPERATORS);
  }
  return operators;
}

export type ConditionIssueReason = 'OPERATOR_NOT_APPLICABLE' | 'INVALID_VALUE';

/**
 * Problema de una condición frente a las reglas efectivas de la variable a la
 * que se refiere, o `null` si vale: el operador debe aplicar a su tipo y el valor
 * (o cada valor de la lista, de 1 a 50) debe ser válido para esa variable.
 */
export function conditionIssue(
  condition: RecipeCondition,
  referenced: RecipeValueRules,
): ConditionIssueReason | null {
  if (!operatorsFor(referenced).includes(condition.operator)) {
    return 'OPERATOR_NOT_APPLICABLE';
  }
  const isList = LIST_OPERATORS.includes(condition.operator);
  const { value } = condition;
  if (isList) {
    const valid =
      Array.isArray(value) &&
      value.length >= 1 &&
      value.length <= MAX_CONDITION_LIST_VALUES &&
      value.every((item) => recipeValueIssue(referenced, item) === null);
    return valid ? null : 'INVALID_VALUE';
  }
  if (Array.isArray(value) || recipeValueIssue(referenced, value) !== null) {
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

/**
 * `true` si al menos un grupo tiene todas sus condiciones cumplidas (O entre
 * grupos, Y dentro de cada uno). Sin grupos, la variable se ve siempre.
 */
export function groupsHold(
  groups: readonly ConditionGroup[] | null,
  holds: (condition: RecipeCondition) => boolean,
): boolean {
  if (!groups || groups.length === 0) {
    return true;
  }
  return groups.some((group) => group.conditions.every(holds));
}

/** Variables a las que se refieren las condiciones de unos grupos, sin repetir. */
export function referencedVariables(groups: readonly ConditionGroup[] | null): string[] {
  return [
    ...new Set(
      (groups ?? []).flatMap((group) =>
        group.conditions.map((condition) => condition.signalVariableName),
      ),
    ),
  ];
}

/**
 * Primer ciclo entre condiciones (A depende de B y B de A, directa o
 * indirectamente), como la lista de variables que lo recorren cerrándose en la
 * primera (`['A', 'B', 'A']`), o `null` si no hay ninguno.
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
