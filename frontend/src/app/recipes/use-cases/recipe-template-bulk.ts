import {
  ConditionGroup,
  RecipeCondition,
  RecipeTemplateVariable,
  RecipeVariableMode,
} from '../entities/recipe-template.model';
import { RecipeValue } from '../entities/recipe.model';
import {
  MAX_CONDITION_GROUPS,
  MAX_CONDITIONS_PER_GROUP,
  conditionIssue,
  findConditionCycle,
  referencedVariables,
} from './recipe-conditions';
import { recipeValueError } from './recipe-rules';
import {
  MAX_DIMENSIONS,
  changeMode,
  conditionDependencies,
  isVisibleMode,
  previewVariable,
} from './recipe-template-rules';

/**
 * Acciones de la selección múltiple de la pestaña «Variables»
 * (docs/specs/27-dimensiones-subrecetas.md, "Selección múltiple"). Cada acción
 * se aplica solo donde es válida: devuelve las variables resultantes, las que
 * se han cambiado, las que se han saltado con su motivo y su estado anterior
 * para «Deshacer». No se omite nada sin decirlo.
 */

export interface BulkSkip {
  signalVariableName: string;
  reason: string;
}

export interface BulkResult {
  variables: RecipeTemplateVariable[];
  applied: string[];
  skipped: BulkSkip[];
  /** Estado anterior de las variables cambiadas, para deshacer. */
  previous: RecipeTemplateVariable[];
}

export type WhenHiddenChoice = { kind: 'DEFAULT' } | { kind: 'VALUE'; value: RecipeValue | null };

type Step = (
  variable: RecipeTemplateVariable,
  current: readonly RecipeTemplateVariable[],
) => RecipeTemplateVariable | string;

/**
 * Aplica `step` a las seleccionadas en el orden de la GVL. `step` devuelve la
 * variable cambiada o el motivo por el que se salta; cada paso ve los cambios
 * de los anteriores (así se detectan los ciclos que se formarían entre ellas).
 */
function applyToSelection(
  variables: readonly RecipeTemplateVariable[],
  selected: ReadonlySet<string>,
  step: Step,
): BulkResult {
  let current = [...variables];
  const applied: string[] = [];
  const skipped: BulkSkip[] = [];
  const previous: RecipeTemplateVariable[] = [];
  for (const original of variables) {
    if (!selected.has(original.signalVariableName)) {
      continue;
    }
    const variable = current.find(
      (candidate) => candidate.signalVariableName === original.signalVariableName,
    ) as RecipeTemplateVariable;
    const outcome = step(variable, current);
    if (typeof outcome === 'string') {
      skipped.push({ signalVariableName: original.signalVariableName, reason: outcome });
      continue;
    }
    applied.push(original.signalVariableName);
    previous.push(original);
    current = current.map((candidate) =>
      candidate.signalVariableName === original.signalVariableName
        ? { ...outcome, isUnconfigured: false }
        : candidate,
    );
  }
  return { variables: current, applied, skipped, previous };
}

/** Devuelve las variables cambiadas por una acción a su estado anterior. */
export function undoBulk(
  variables: readonly RecipeTemplateVariable[],
  previous: readonly RecipeTemplateVariable[],
): RecipeTemplateVariable[] {
  const byName = new Map(previous.map((variable) => [variable.signalVariableName, variable]));
  return variables.map((variable) => byName.get(variable.signalVariableName) ?? variable);
}

/** «Aplicado a 12 de 14. No se ha aplicado a: rEspiras (motivo), …». */
export function bulkSummary(result: Pick<BulkResult, 'applied' | 'skipped'>): string {
  const total = result.applied.length + result.skipped.length;
  if (result.skipped.length === 0) {
    return total === 1
      ? 'Aplicado a la variable seleccionada.'
      : `Aplicado a las ${total} seleccionadas.`;
  }
  const skipped = result.skipped
    .map((skip) => `${skip.signalVariableName} (${skip.reason})`)
    .join(', ');
  return `Aplicado a ${result.applied.length} de ${total}. No se ha aplicado a: ${skipped}.`;
}

function usersOf(
  name: string,
  variables: readonly RecipeTemplateVariable[],
): RecipeTemplateVariable[] {
  return variables.filter(
    (variable) =>
      variable.signalVariableName !== name &&
      isVisibleMode(variable.config.mode) &&
      referencedVariables(variable.config.conditionGroups).includes(name),
  );
}

// ---------------------------------------------------------------------------
// Dimensión y modo
// ---------------------------------------------------------------------------

/** Pasa las seleccionadas a una dimensión (spec 27, acción «Dimensión»). */
export function bulkSetDimension(
  variables: readonly RecipeTemplateVariable[],
  selected: ReadonlySet<string>,
  dimension: number,
): BulkResult {
  const targetOf = (variable: RecipeTemplateVariable) =>
    selected.has(variable.signalVariableName) ? dimension : variable.config.dimension;
  return applyToSelection(variables, selected, (variable, current) => {
    const byName = new Map(current.map((entry) => [entry.signalVariableName, entry]));
    const name = variable.signalVariableName;
    if (variable.config.repeatsDimension) {
      if (dimension >= MAX_DIMENSIONS) {
        return `es la variable de bucle y la dimensión ${MAX_DIMENSIONS} no tiene siguiente`;
      }
      const other = current.find(
        (entry) =>
          entry.signalVariableName !== name &&
          entry.config.repeatsDimension &&
          targetOf(entry) === dimension,
      );
      if (other) {
        return `la dimensión ${dimension} ya tiene variable de bucle (${other.signalVariableName})`;
      }
    }
    const laterReference = referencedVariables(variable.config.conditionGroups).some((ref) => {
      const referenced = byName.get(ref);
      return referenced !== undefined && targetOf(referenced) > dimension;
    });
    if (laterReference) {
      return 'la condición mira a una dimensión posterior';
    }
    const earlierUser = usersOf(name, current).find((user) => targetOf(user) < dimension);
    if (earlierUser) {
      return `la usan las condiciones de ${earlierUser.signalVariableName}, en una dimensión anterior`;
    }
    return { ...variable, config: { ...variable.config, dimension } };
  });
}

/**
 * Cambia el modo de las seleccionadas (spec 27, acción «Modo»). Las que pasan a
 * fijas toman su valor por defecto si lo tienen (si no, la validación marca que
 * falta el valor fijo). No oculta las que usan otras condiciones ni las de bucle.
 */
export function bulkSetMode(
  variables: readonly RecipeTemplateVariable[],
  selected: ReadonlySet<string>,
  mode: RecipeVariableMode,
  titleVariables: ReadonlySet<string> = new Set(),
): BulkResult {
  const hides = !isVisibleMode(mode);
  return applyToSelection(variables, selected, (variable, current) => {
    if (variable.config.mode === mode) {
      return variable;
    }
    if (hides && variable.config.repeatsDimension) {
      return 'es la variable de bucle';
    }
    if (hides && titleVariables.has(variable.signalVariableName)) {
      return 'es la variable para el título de su dimensión';
    }
    const user = hides
      ? usersOf(variable.signalVariableName, current).find(
          (candidate) => !selected.has(candidate.signalVariableName),
        )
      : undefined;
    if (user) {
      return `la usan las condiciones de ${user.signalVariableName}`;
    }
    return changeMode(variable, mode);
  });
}

// ---------------------------------------------------------------------------
// Condiciones
// ---------------------------------------------------------------------------

/**
 * Motivo por el que una variable no admite unas condiciones, o `null`: debe
 * verse, no ser la de bucle, y cada condición mirar a otra variable visible de
 * su dimensión o anterior con un operador y un valor válidos.
 */
function conditionsSkipReason(
  variable: RecipeTemplateVariable,
  conditions: readonly RecipeCondition[],
  current: readonly RecipeTemplateVariable[],
): string | null {
  if (!isVisibleMode(variable.config.mode)) {
    return 'no se ve en el formulario';
  }
  if (variable.config.repeatsDimension) {
    return 'es la variable de bucle';
  }
  const byName = new Map(current.map((entry) => [entry.signalVariableName, entry]));
  for (const condition of conditions) {
    if (condition.signalVariableName === variable.signalVariableName) {
      return 'la condición mira a sí misma';
    }
    const referenced = byName.get(condition.signalVariableName);
    if (!referenced || !isVisibleMode(referenced.config.mode)) {
      return 'la variable de la condición no se ve en el formulario';
    }
    if (referenced.config.dimension > variable.config.dimension) {
      return 'la condición mira a una dimensión posterior';
    }
    if (conditionIssue(condition, previewVariable(referenced)) !== null) {
      return 'el tipo de la variable no admite esa condición';
    }
  }
  return null;
}

/** Con condiciones nuevas, «Valor cuando está oculta» empieza con el valor por defecto. */
function withGroups(
  variable: RecipeTemplateVariable,
  groups: ConditionGroup[] | null,
  current: readonly RecipeTemplateVariable[],
): RecipeTemplateVariable | string {
  const config = {
    ...variable.config,
    conditionGroups: groups && groups.length > 0 ? groups : null,
    valueWhenHidden:
      groups && groups.length > 0
        ? (variable.config.valueWhenHidden ??
          variable.config.defaultValue ??
          (variable.config.mode === 'FIXED_VISIBLE' ? variable.config.fixedValue : null))
        : null,
  };
  const next = { ...variable, config };
  const updated = current.map((entry) =>
    entry.signalVariableName === variable.signalVariableName ? next : entry,
  );
  const cycle = findConditionCycle(conditionDependencies(updated));
  if (cycle?.includes(variable.signalVariableName)) {
    return `crearía un ciclo: ${cycle.join(' → ')}`;
  }
  return next;
}

/**
 * «Añadir condición a todas»: añade `conditions` (unidas con «y») a cada grupo
 * de cada variable; si no tenía, crea uno con ellas.
 */
export function bulkAddCondition(
  variables: readonly RecipeTemplateVariable[],
  selected: ReadonlySet<string>,
  conditions: readonly RecipeCondition[],
): BulkResult {
  return applyToSelection(variables, selected, (variable, current) => {
    const reason = conditionsSkipReason(variable, conditions, current);
    if (reason) {
      return reason;
    }
    const groups = variable.config.conditionGroups ?? [];
    const longest = Math.max(0, ...groups.map((group) => group.conditions.length));
    if (longest + conditions.length > MAX_CONDITIONS_PER_GROUP) {
      return `alguna alternativa pasaría de ${MAX_CONDITIONS_PER_GROUP} condiciones`;
    }
    const added = () => conditions.map((condition) => ({ ...condition }));
    const next =
      groups.length === 0
        ? [{ conditions: added() }]
        : groups.map((group) => ({ conditions: [...group.conditions, ...added()] }));
    return withGroups(variable, next, current);
  });
}

/** «Añadir alternativa a todas»: los grupos de `alternatives` como grupos nuevos de cada variable. */
export function bulkAddAlternative(
  variables: readonly RecipeTemplateVariable[],
  selected: ReadonlySet<string>,
  alternatives: readonly ConditionGroup[],
): BulkResult {
  const conditions = alternatives.flatMap((group) => group.conditions);
  return applyToSelection(variables, selected, (variable, current) => {
    const reason = conditionsSkipReason(variable, conditions, current);
    if (reason) {
      return reason;
    }
    const groups = variable.config.conditionGroups ?? [];
    if (groups.length + alternatives.length > MAX_CONDITION_GROUPS) {
      return `pasaría de ${MAX_CONDITION_GROUPS} alternativas`;
    }
    return withGroups(variable, [...groups, ...alternatives.map(cloneGroup)], current);
  });
}

/** «Sustituir condiciones»: deja a todas exactamente estos grupos. */
export function bulkReplaceConditions(
  variables: readonly RecipeTemplateVariable[],
  selected: ReadonlySet<string>,
  groups: readonly ConditionGroup[],
): BulkResult {
  const conditions = groups.flatMap((group) => group.conditions);
  return applyToSelection(variables, selected, (variable, current) => {
    const reason = conditionsSkipReason(variable, conditions, current);
    if (reason) {
      return reason;
    }
    return withGroups(variable, groups.map(cloneGroup), current);
  });
}

/** «Quitar condiciones». */
export function bulkClearConditions(
  variables: readonly RecipeTemplateVariable[],
  selected: ReadonlySet<string>,
): BulkResult {
  return applyToSelection(variables, selected, (variable) => ({
    ...variable,
    config: { ...variable.config, conditionGroups: null, valueWhenHidden: null },
  }));
}

/** «Valor cuando está oculta»: el valor por defecto de cada una o un valor común. */
export function bulkSetValueWhenHidden(
  variables: readonly RecipeTemplateVariable[],
  selected: ReadonlySet<string>,
  choice: WhenHiddenChoice,
): BulkResult {
  return applyToSelection(variables, selected, (variable) => {
    if (!variable.config.conditionGroups?.length) {
      return 'no tiene condiciones';
    }
    const value = choice.kind === 'DEFAULT' ? variable.config.defaultValue : choice.value;
    if (value === null) {
      return 'no tiene valor por defecto';
    }
    const error = recipeValueError(previewVariable(variable), value);
    if (error) {
      return `el valor no le vale: ${error.replace(/\.$/, '').toLowerCase()}`;
    }
    return { ...variable, config: { ...variable.config, valueWhenHidden: value } };
  });
}

function cloneGroup(group: ConditionGroup): ConditionGroup {
  return { conditions: group.conditions.map((condition) => ({ ...condition })) };
}

/**
 * Variables que puede usar el editor de condiciones de la barra: las visibles
 * que valen para al menos una de las seleccionadas, con cuántas no la admiten.
 */
export function bulkConditionCandidates(
  variables: readonly RecipeTemplateVariable[],
  selected: ReadonlySet<string>,
): { variable: RecipeTemplateVariable; unsupported: number }[] {
  const targets = variables.filter(
    (variable) =>
      selected.has(variable.signalVariableName) &&
      isVisibleMode(variable.config.mode) &&
      !variable.config.repeatsDimension,
  );
  return variables
    .filter((candidate) => isVisibleMode(candidate.config.mode))
    .map((candidate) => ({
      variable: candidate,
      unsupported:
        selected.size -
        targets.filter(
          (target) =>
            target.signalVariableName !== candidate.signalVariableName &&
            candidate.config.dimension <= target.config.dimension,
        ).length,
    }))
    .filter((entry) => entry.unsupported < selected.size);
}

/** `true` si todas las seleccionadas tienen el mismo tipo (para un valor común cuando están ocultas). */
export function sameDataType(
  variables: readonly RecipeTemplateVariable[],
  selected: ReadonlySet<string>,
): string | null {
  const types = new Set(
    variables
      .filter((variable) => selected.has(variable.signalVariableName))
      .map((variable) => variable.dataType),
  );
  return types.size === 1 ? [...types][0] : null;
}
