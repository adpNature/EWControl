import { conditionHolds, groupsHold, type RecipeCondition } from './recipe-conditions.vo';
import {
  isFixedMode,
  isVisibleMode,
  type ResolvedDimension,
  type ResolvedRecipeTemplate,
  type ResolvedTemplateVariable,
} from './recipe-template.vo';
import {
  assessRecipe,
  type RecipeValue,
  type RecipeValueEntry,
  recipeValueIssue,
  type RecipeValueIssue,
  type RecipeValueIssueReason,
  type RecipeValueRuleReason,
  validateRecipeValues,
} from './recipe.vo';

/**
 * Recetas con subrecetas (docs/specs/27-dimensiones-subrecetas.md): la raíz
 * guarda los valores de la dimensión 1 y cada subreceta los de su dimensión.
 * Todo lo de este fichero son funciones puras sobre una receta base ya resuelta.
 */

/** Como mucho 500 subrecetas por receta, sumando todos los niveles (spec 27). */
export const MAX_SUBRECIPES = 500;

/** Un nodo del árbol: la receta (dimensión 1) o una subreceta. */
export type RecipeNode = { values: RecipeValueEntry[]; subrecipes: RecipeNode[] };

/** Índices desde la raíz: `[]` es la receta, `[1, 0]` la primera subreceta de la segunda. */
export type RecipePath = number[];

export type MissingRecipeVariable = { path: RecipePath; signalVariableName: string };

export type StaleRecipeTreeValue = RecipeValueEntry & {
  path: RecipePath;
  reason: RecipeValueRuleReason | 'SUBRECIPE_COUNT_MISMATCH';
  expected?: number;
  actual?: number;
};

export type IgnoredRecipeValue = RecipeValueEntry & {
  path: RecipePath;
  reason: 'NOT_EDITABLE' | 'HIDDEN_BY_CONDITION';
};

/** Estado de una receta guardada frente a la receta base en vigor (spec 27, "Receta completa"). */
export type RecipeTreeAssessment = {
  /** Valores válidos de la dimensión 1, en el orden de la GVL. */
  values: RecipeValueEntry[];
  /** Subrecetas con solo sus valores válidos. */
  subrecipes: RecipeNode[];
  missingVariables: MissingRecipeVariable[];
  staleValues: StaleRecipeTreeValue[];
  ignoredValues: IgnoredRecipeValue[];
  isComplete: boolean;
};

export type RecipeTreeIssueReason =
  | RecipeValueIssueReason
  | 'SUBRECIPE_COUNT_MISMATCH'
  | 'UNEXPECTED_SUBRECIPES'
  | 'TOO_MANY_SUBRECIPES';

/** Problema de los valores de una receta al crearla o editarla, con su ruta. */
export type RecipeTreeIssue = Omit<RecipeValueIssue, 'signalVariableName' | 'reason'> & {
  path: RecipePath;
  signalVariableName?: string;
  reason: RecipeTreeIssueReason;
  expected?: number;
  actual?: number;
};

export type EffectiveRecipeValue = RecipeValueEntry & {
  source: 'RECIPE' | 'FIXED' | 'WHEN_HIDDEN';
};

/** Lo que llegaría a la máquina en un nodo (spec 27, "Lo que llega a la receta activa"). */
export type EffectiveRecipeNode = {
  values: EffectiveRecipeValue[];
  subrecipes: (EffectiveRecipeNode & { title: string })[];
};

type TreeContext = {
  byDimension: Map<number, ResolvedTemplateVariable[]>;
  byName: Map<string, ResolvedTemplateVariable>;
  dimensions: Map<number, ResolvedDimension>;
};

function treeContext(template: ResolvedRecipeTemplate): TreeContext {
  const byDimension = new Map<number, ResolvedTemplateVariable[]>();
  for (const entry of template.variables) {
    byDimension.set(entry.config.dimension, [
      ...(byDimension.get(entry.config.dimension) ?? []),
      entry,
    ]);
  }
  return {
    byDimension,
    byName: new Map(template.variables.map((entry) => [entry.config.signalVariableName, entry])),
    dimensions: new Map(template.dimensions.map((dimension) => [dimension.number, dimension])),
  };
}

/** Valores de un nodo ya evaluado: visibilidad de sus variables y valores conocidos. */
type NodeEvaluation = {
  variables: ResolvedTemplateVariable[];
  isVisible: (signalVariableName: string) => boolean;
  /** Valores válidos de las variables del nodo (editables o fijos), visibles o no. */
  own: Map<string, RecipeValue>;
  /** Valores visibles y válidos del nodo y de sus antecesores: lo que ven sus subrecetas. */
  scope: Map<string, RecipeValue>;
};

/**
 * Evalúa las condiciones de un nodo (spec 27, "Condiciones"): una variable se ve
 * si se cumple alguno de sus grupos, mirando los valores del propio nodo y de
 * sus antecesores (nunca los de un nodo hermano). Una condición sobre una
 * variable oculta o sin un valor válido no se cumple.
 */
function evaluateNode(
  ctx: TreeContext,
  dimension: number,
  values: readonly RecipeValueEntry[],
  parentScope: ReadonlyMap<string, RecipeValue>,
): NodeEvaluation {
  const variables = ctx.byDimension.get(dimension) ?? [];
  const inNode = new Map(variables.map((entry) => [entry.config.signalVariableName, entry]));
  const stored = firstValues(values);
  const own = new Map<string, RecipeValue>();
  for (const { config, rules } of variables) {
    const name = config.signalVariableName;
    const value =
      config.mode === 'EDITABLE'
        ? stored.get(name)
        : isFixedMode(config.mode)
          ? config.fixedValue
          : null;
    if (value !== undefined && value !== null && recipeValueIssue(rules, value) === null) {
      own.set(name, value);
    }
  }
  const memo = new Map<string, boolean>();
  const visiting = new Set<string>();
  const isVisible = (name: string): boolean => {
    const entry = inNode.get(name);
    if (!entry || !isVisibleMode(entry.config.mode) || visiting.has(name)) {
      return false;
    }
    if (!memo.has(name)) {
      visiting.add(name);
      memo.set(name, groupsHold(entry.config.conditionGroups, holds));
      visiting.delete(name);
    }
    return memo.get(name) as boolean;
  };
  const holds = (condition: RecipeCondition): boolean => {
    const name = condition.signalVariableName;
    const current = inNode.has(name)
      ? isVisible(name)
        ? own.get(name)
        : undefined
      : parentScope.get(name);
    return current !== undefined && conditionHolds(condition, current);
  };
  const scope = new Map(parentScope);
  for (const { config } of variables) {
    const name = config.signalVariableName;
    if (own.has(name) && isVisible(name)) {
      scope.set(name, own.get(name) as RecipeValue);
    }
  }
  return { variables, isVisible, own, scope };
}

function firstValues(values: readonly RecipeValueEntry[]): Map<string, RecipeValue> {
  const result = new Map<string, RecipeValue>();
  for (const entry of values) {
    if (!result.has(entry.signalVariableName)) {
      result.set(entry.signalVariableName, entry.value);
    }
  }
  return result;
}

function editableVisible(evaluation: NodeEvaluation): ResolvedTemplateVariable[] {
  return evaluation.variables.filter(
    (entry) =>
      entry.config.mode === 'EDITABLE' && evaluation.isVisible(entry.config.signalVariableName),
  );
}

/** Número de subrecetas que pide la variable de bucle del nodo, si tiene un valor válido. */
function repeatCount(
  ctx: TreeContext,
  dimension: number,
  evaluation: NodeEvaluation,
): { variable: string; count: number | undefined } | null {
  const variable = ctx.dimensions.get(dimension)?.repeatVariable ?? null;
  if (!variable) {
    return null;
  }
  const value = evaluation.own.get(variable);
  return { variable, count: typeof value === 'number' ? value : undefined };
}

/** Número de subrecetas de un árbol, sumando todos los niveles. */
export function countSubrecipes(node: RecipeNode): number {
  return node.subrecipes.reduce((total, child) => total + 1 + countSubrecipes(child), 0);
}

/**
 * Compara una receta guardada con la receta base en vigor (spec 27, "Receta
 * completa" y "Recetas que pasan a incompletas"): en la raíz y en cada subreceta,
 * un valor válido para cada variable editable visible y tantas subrecetas como
 * pide su bucle. Los valores de variables ocultas por condición o que ya no son
 * editables en esa dimensión, y las subrecetas de un bucle que ya no existe, se
 * apartan sin dejar la receta incompleta.
 */
export function assessRecipeTree(
  root: RecipeNode,
  template: ResolvedRecipeTemplate,
): RecipeTreeAssessment {
  const ctx = treeContext(template);
  const result: Omit<RecipeTreeAssessment, 'values' | 'subrecipes' | 'isComplete'> = {
    missingVariables: [],
    staleValues: [],
    ignoredValues: [],
  };
  const clean = assessNode(ctx, root, 1, [], new Map(), result);
  return {
    values: clean.values,
    subrecipes: clean.subrecipes,
    ...result,
    isComplete: result.missingVariables.length === 0 && result.staleValues.length === 0,
  };
}

function assessNode(
  ctx: TreeContext,
  node: RecipeNode,
  dimension: number,
  path: RecipePath,
  parentScope: ReadonlyMap<string, RecipeValue>,
  result: Omit<RecipeTreeAssessment, 'values' | 'subrecipes' | 'isComplete'>,
): RecipeNode {
  const evaluation = evaluateNode(ctx, dimension, node.values, parentScope);
  const flat = assessRecipe(
    node.values,
    editableVisible(evaluation).map((entry) => entry.rules),
  );
  for (const signalVariableName of flat.missingVariables) {
    result.missingVariables.push({ path, signalVariableName });
  }
  for (const stale of flat.staleValues) {
    result.staleValues.push({ ...stale, path });
  }
  for (const ignored of flat.ignoredValues) {
    const entry = ctx.byName.get(ignored.signalVariableName);
    const hiddenByCondition =
      entry?.config.mode === 'EDITABLE' && entry.config.dimension === dimension;
    result.ignoredValues.push({
      ...ignored,
      path,
      reason: hiddenByCondition ? 'HIDDEN_BY_CONDITION' : 'NOT_EDITABLE',
    });
  }
  const repeat = repeatCount(ctx, dimension, evaluation);
  if (!repeat) {
    node.subrecipes.forEach((child, index) => ignoreSubtree(child, [...path, index], result));
    return { values: flat.values, subrecipes: [] };
  }
  if (repeat.count !== undefined && repeat.count !== node.subrecipes.length) {
    result.staleValues.push({
      path,
      signalVariableName: repeat.variable,
      value: repeat.count,
      reason: 'SUBRECIPE_COUNT_MISMATCH',
      expected: repeat.count,
      actual: node.subrecipes.length,
    });
  }
  return {
    values: flat.values,
    subrecipes: node.subrecipes.map((child, index) =>
      assessNode(ctx, child, dimension + 1, [...path, index], evaluation.scope, result),
    ),
  };
}

function ignoreSubtree(
  node: RecipeNode,
  path: RecipePath,
  result: Pick<RecipeTreeAssessment, 'ignoredValues'>,
): void {
  for (const entry of node.values) {
    result.ignoredValues.push({ ...entry, path, reason: 'NOT_EDITABLE' });
  }
  node.subrecipes.forEach((child, index) => ignoreSubtree(child, [...path, index], result));
}

/**
 * Valida los valores de una receta al crearla o editarla (spec 27, criterio
 * backend 3): la raíz y cada subreceta con las reglas de su dimensión, tantas
 * subrecetas como pide cada bucle, ninguna donde no hay bucle y como mucho 500.
 * Los valores de variables ocultas por condición se descartan sin error.
 * Devuelve todos los problemas y la receta normalizada para guardarla (solo
 * válida si no hay problemas): en cada nodo, las variables editables visibles en
 * el orden de la GVL.
 */
export function validateRecipeTree(
  root: RecipeNode,
  template: ResolvedRecipeTemplate,
): { issues: RecipeTreeIssue[]; normalized: RecipeNode } {
  if (countSubrecipes(root) > MAX_SUBRECIPES) {
    return { issues: [{ path: [], reason: 'TOO_MANY_SUBRECIPES' }], normalized: root };
  }
  const ctx = treeContext(template);
  const issues: RecipeTreeIssue[] = [];
  const normalized = validateNode(ctx, root, 1, [], new Map(), issues);
  return { issues, normalized };
}

function validateNode(
  ctx: TreeContext,
  node: RecipeNode,
  dimension: number,
  path: RecipePath,
  parentScope: ReadonlyMap<string, RecipeValue>,
  issues: RecipeTreeIssue[],
): RecipeNode {
  const evaluation = evaluateNode(ctx, dimension, node.values, parentScope);
  const visible = editableVisible(evaluation);
  const hiddenEditable = new Set(
    evaluation.variables
      .filter((entry) => entry.config.mode === 'EDITABLE')
      .map((entry) => entry.config.signalVariableName)
      .filter((name) => !evaluation.isVisible(name)),
  );
  const submitted = node.values.filter((entry) => !hiddenEditable.has(entry.signalVariableName));
  const unknownReason = (name: string): RecipeValueIssueReason => {
    const entry = ctx.byName.get(name);
    if (!entry) {
      return 'NOT_A_RECIPE_VARIABLE';
    }
    return entry.config.mode === 'EDITABLE' ? 'WRONG_DIMENSION' : 'NOT_EDITABLE';
  };
  for (const issue of validateRecipeValues(
    submitted,
    visible.map((entry) => entry.rules),
    unknownReason,
  )) {
    issues.push({ ...issue, path });
  }
  const submittedValues = firstValues(submitted);
  const values = visible.map(({ config }) => ({
    signalVariableName: config.signalVariableName,
    value: submittedValues.get(config.signalVariableName) as RecipeValue,
  }));
  const repeat = repeatCount(ctx, dimension, evaluation);
  if (!repeat) {
    if (node.subrecipes.length > 0) {
      issues.push({ path, reason: 'UNEXPECTED_SUBRECIPES' });
    }
    return { values, subrecipes: [] };
  }
  if (repeat.count !== undefined && repeat.count !== node.subrecipes.length) {
    issues.push({
      path,
      signalVariableName: repeat.variable,
      reason: 'SUBRECIPE_COUNT_MISMATCH',
      expected: repeat.count,
      actual: node.subrecipes.length,
    });
  }
  return {
    values,
    subrecipes: node.subrecipes.map((child, index) =>
      validateNode(ctx, child, dimension + 1, [...path, index], evaluation.scope, issues),
    ),
  };
}

/**
 * Lo que llegaría a la máquina con esta receta (spec 27, "Lo que llega a la
 * receta activa"): en cada nodo, el valor de la receta de las editables visibles,
 * el fijo de las fijas y `valueWhenHidden` de las ocultas por sus condiciones, en
 * el orden de la GVL y sin las `HIDDEN`; cada subreceta con su título. `null` si
 * la receta no está completa o la receta base no es válida.
 */
export function effectiveRecipeTree(
  assessment: Pick<RecipeTreeAssessment, 'values' | 'subrecipes' | 'isComplete'>,
  template: ResolvedRecipeTemplate,
): EffectiveRecipeNode | null {
  if (!assessment.isComplete || !template.isValid) {
    return null;
  }
  return effectiveNode(
    treeContext(template),
    { values: assessment.values, subrecipes: assessment.subrecipes },
    1,
    new Map(),
  );
}

function effectiveNode(
  ctx: TreeContext,
  node: RecipeNode,
  dimension: number,
  parentScope: ReadonlyMap<string, RecipeValue>,
): EffectiveRecipeNode {
  const evaluation = evaluateNode(ctx, dimension, node.values, parentScope);
  const fromRecipe = firstValues(node.values);
  const values: EffectiveRecipeValue[] = [];
  for (const { config } of evaluation.variables) {
    const signalVariableName = config.signalVariableName;
    if (config.mode === 'HIDDEN') {
      continue;
    }
    if (isVisibleMode(config.mode) && !evaluation.isVisible(signalVariableName)) {
      values.push({
        signalVariableName,
        value: config.valueWhenHidden as RecipeValue,
        source: 'WHEN_HIDDEN',
      });
    } else if (config.mode === 'EDITABLE') {
      values.push({
        signalVariableName,
        value: fromRecipe.get(signalVariableName) as RecipeValue,
        source: 'RECIPE',
      });
    } else {
      values.push({ signalVariableName, value: config.fixedValue as RecipeValue, source: 'FIXED' });
    }
  }
  const next = ctx.dimensions.get(dimension + 1);
  const subrecipes = repeatCount(ctx, dimension, evaluation)
    ? node.subrecipes.map((child, index) => {
        const effective = effectiveNode(ctx, child, dimension + 1, evaluation.scope);
        return { title: subrecipeTitle(next, index, effective.values), ...effective };
      })
    : [];
  return { values, subrecipes };
}

/** «Bobinado 2 · Secundario»: nombre de la dimensión, número y valor de su variable de título. */
function subrecipeTitle(
  dimension: ResolvedDimension | undefined,
  index: number,
  values: readonly EffectiveRecipeValue[],
): string {
  const base = `${dimension?.name ?? 'Subreceta'} ${index + 1}`;
  const titleValue = values.find(
    (entry) => entry.signalVariableName === dimension?.titleVariable,
  )?.value;
  const text = titleValue === undefined ? '' : String(titleValue).trim();
  return text ? `${base} · ${text}` : base;
}

/** Resultado de `POST …/recipe-template/impact` (spec 26). */
export type TemplateImpact = {
  recipesBecomingIncomplete: number;
  activeRecipeBecomingIncomplete: { id: string; title: string } | null;
  examples: string[];
};

const MAX_IMPACT_EXAMPLES = 10;

/**
 * Recetas que hoy están completas y con la receta base propuesta no lo estarían
 * (spec 26, criterio backend 4; spec 27, criterio backend 6). Las recetas ya
 * incompletas no cuentan.
 */
export function computeTemplateImpact(
  recipes: readonly (RecipeNode & { id: string; title: string; isActivated: boolean })[],
  current: ResolvedRecipeTemplate,
  proposed: ResolvedRecipeTemplate,
): TemplateImpact {
  const affected = recipes.filter(
    (recipe) =>
      assessRecipeTree(recipe, current).isComplete &&
      !assessRecipeTree(recipe, proposed).isComplete,
  );
  const active = affected.find((recipe) => recipe.isActivated);
  return {
    recipesBecomingIncomplete: affected.length,
    activeRecipeBecomingIncomplete: active ? { id: active.id, title: active.title } : null,
    examples: affected.slice(0, MAX_IMPACT_EXAMPLES).map((recipe) => recipe.title),
  };
}
