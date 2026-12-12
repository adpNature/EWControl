import { RecipeCondition, RecipeLayout } from '../entities/recipe-template.model';
import {
  RecipeFormDimension,
  RecipeNode,
  RecipePath,
  RecipeValue,
  RecipeValueEntry,
  RecipeValueIssue,
  RecipeVariable,
  RecipeVariableSet,
} from '../entities/recipe.model';
import { conditionHolds, groupsHold } from './recipe-conditions';
import { formatRecipeValue, initialValue, issueMessage, recipeValueError } from './recipe-rules';

/**
 * Árbol de una receta en el formulario (docs/specs/27-dimensiones-subrecetas.md,
 * "Formulario de recetas"): la raíz es la dimensión 1 y cada subreceta la de su
 * dimensión. Funciones puras: la página guarda el árbol y estas lo evalúan
 * (visibilidad, errores, bucles) y lo transforman sin mutarlo.
 */

/** Como mucho 500 subrecetas por receta, sumando todos los niveles. */
export const MAX_SUBRECIPES = 500;
/** Por encima de este número de subrecetas, el paginador usa un desplegable. */
export const PAGER_BUTTON_LIMIT = 10;
const MAX_REPEAT_COUNT = 50;

export type DraftValues = Record<string, RecipeValue | null>;

/** Un nodo del formulario. Conserva lo escrito en variables ocultas mientras no se guarde. */
export interface DraftNode {
  uid: string;
  values: DraftValues;
  subrecipes: DraftNode[];
}

/** Variables y dimensiones del formulario, tal como llegan de `recipe-variables`. */
export interface RecipeFormModel {
  variables: RecipeVariable[];
  dimensions: RecipeFormDimension[];
  layouts: Map<number, RecipeLayout>;
}

export function toFormModel(set: RecipeVariableSet): RecipeFormModel {
  return {
    variables: set.variables,
    dimensions: set.dimensions?.length
      ? set.dimensions
      : [{ number: 1, name: null, titleVariable: null, repeatVariable: null }],
    layouts: new Map((set.layouts ?? []).map((layout) => [layout.dimension, layout])),
  };
}

export function dimensionOf(variable: RecipeVariable): number {
  return variable.dimension ?? 1;
}

export function variablesOf(model: RecipeFormModel, dimension: number): RecipeVariable[] {
  return model.variables.filter((variable) => dimensionOf(variable) === dimension);
}

export function dimensionInfo(
  model: RecipeFormModel,
  dimension: number,
): RecipeFormDimension | undefined {
  return model.dimensions.find((candidate) => candidate.number === dimension);
}

function isEditable(variable: RecipeVariable): boolean {
  return variable.mode !== 'FIXED_VISIBLE';
}

export function pathKey(path: RecipePath): string {
  return path.join('.');
}

let nextUid = 0;

function uid(): string {
  nextUid += 1;
  return `node-${nextUid}`;
}

// ---------------------------------------------------------------------------
// Evaluación de un nodo
// ---------------------------------------------------------------------------

export interface NodeEvaluation {
  /** Variables de la dimensión que se ven con los valores actuales. */
  visible: ReadonlySet<string>;
  /** Valores visibles y válidos del nodo y de sus antecesores: lo que ven sus subrecetas. */
  scope: ReadonlyMap<string, RecipeValue>;
  /** Variable de bucle y su valor si es válido (1 a 50). */
  repeat: { variable: string; count: number | null } | null;
}

/**
 * Visibilidad de las variables de un nodo: una variable se ve si se cumple
 * alguno de sus grupos mirando los valores del propio nodo y de sus
 * antecesores (nunca de una subreceta hermana). Una condición sobre una
 * variable oculta o sin un valor válido no se cumple.
 */
export function evaluateNode(
  model: RecipeFormModel,
  dimension: number,
  values: DraftValues,
  parentScope: ReadonlyMap<string, RecipeValue>,
): NodeEvaluation {
  const variables = variablesOf(model, dimension);
  const inNode = new Map(variables.map((variable) => [variable.signalVariableName, variable]));
  const own = new Map<string, RecipeValue>();
  for (const variable of variables) {
    const value = isEditable(variable)
      ? values[variable.signalVariableName]
      : (variable.fixedValue ?? null);
    if (value !== undefined && value !== null && recipeValueError(variable, value) === null) {
      own.set(variable.signalVariableName, value);
    }
  }
  const memo = new Map<string, boolean>();
  const visiting = new Set<string>();
  const isVisible = (name: string): boolean => {
    const variable = inNode.get(name);
    if (!variable || visiting.has(name)) {
      return false;
    }
    if (!memo.has(name)) {
      visiting.add(name);
      memo.set(name, groupsHold(variable.conditionGroups, holds));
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
  const visible = new Set(
    variables.map((variable) => variable.signalVariableName).filter((name) => isVisible(name)),
  );
  const scope = new Map(parentScope);
  for (const name of visible) {
    if (own.has(name)) {
      scope.set(name, own.get(name) as RecipeValue);
    }
  }
  const repeatVariable = dimensionInfo(model, dimension)?.repeatVariable ?? null;
  let repeat: NodeEvaluation['repeat'] = null;
  if (repeatVariable) {
    const value = own.get(repeatVariable);
    repeat = {
      variable: repeatVariable,
      count:
        typeof value === 'number' &&
        Number.isInteger(value) &&
        value >= 1 &&
        value <= MAX_REPEAT_COUNT
          ? value
          : null,
    };
  }
  return { visible, scope, repeat };
}

/** Un nodo evaluado, con su ruta y los errores de sus variables editables visibles. */
export interface NodeState {
  path: RecipePath;
  dimension: number;
  node: DraftNode;
  evaluation: NodeEvaluation;
  /** Error de cada editable visible (`null` si su valor es válido). */
  errors: Record<string, string | null>;
  /** «Bobinado 2 · Secundario» (vacío en la raíz). */
  title: string;
}

/** Todos los nodos del árbol en orden (la raíz primero), ya evaluados. */
export function flattenTree(model: RecipeFormModel, root: DraftNode): NodeState[] {
  const result: NodeState[] = [];
  const walk = (
    node: DraftNode,
    dimension: number,
    path: RecipePath,
    parentScope: ReadonlyMap<string, RecipeValue>,
    title: string,
  ) => {
    const evaluation = evaluateNode(model, dimension, node.values, parentScope);
    const errors: Record<string, string | null> = {};
    for (const variable of variablesOf(model, dimension)) {
      if (isEditable(variable) && evaluation.visible.has(variable.signalVariableName)) {
        errors[variable.signalVariableName] = recipeValueError(
          variable,
          node.values[variable.signalVariableName] ?? null,
        );
      }
    }
    result.push({ path, dimension, node, evaluation, errors, title });
    if (evaluation.repeat) {
      const next = dimensionInfo(model, dimension + 1);
      node.subrecipes.forEach((child, index) =>
        walk(
          child,
          dimension + 1,
          [...path, index],
          evaluation.scope,
          subrecipeTitle(model, next, index, child.values),
        ),
      );
    }
  };
  walk(root, 1, [], new Map(), '');
  return result;
}

/** «Bobinado 2 · Secundario»: nombre de la dimensión, número y valor de su variable de título. */
export function subrecipeTitle(
  model: RecipeFormModel,
  dimension: RecipeFormDimension | undefined,
  index: number,
  values: DraftValues,
): string {
  const base = `${dimension?.name ?? 'Subreceta'} ${index + 1}`;
  const titleVariable = dimension?.titleVariable;
  const value = titleVariable ? values[titleVariable] : null;
  if (value === null || value === undefined || String(value).trim() === '') {
    return base;
  }
  const variable = model.variables.find(
    (candidate) => candidate.signalVariableName === titleVariable,
  );
  return `${base} · ${variable ? formatRecipeValue(variable, value) : String(value)}`;
}

// ---------------------------------------------------------------------------
// Construcción y cambios del árbol
// ---------------------------------------------------------------------------

/** Contador de nodos que aún se pueden crear sin pasar del límite. */
interface Budget {
  remaining: number;
}

/**
 * Nodo nuevo de una dimensión con los valores iniciales (spec 25 y 26) y, si su
 * bucle tiene un valor por defecto, sus subrecetas, sin pasar del límite total.
 */
export function createNode(
  model: RecipeFormModel,
  dimension: number,
  budget: Budget = { remaining: MAX_SUBRECIPES },
): DraftNode {
  const values: DraftValues = {};
  for (const variable of variablesOf(model, dimension)) {
    if (isEditable(variable)) {
      values[variable.signalVariableName] = initialValue(variable);
    }
  }
  const node: DraftNode = { uid: uid(), values, subrecipes: [] };
  return growChildren(model, node, dimension, new Map(), budget);
}

/**
 * Árbol de ejemplo para la vista previa de la receta base (spec 27): como una
 * receta nueva, pero cada bucle editable empieza en `sample` subrecetas si sus
 * reglas lo admiten, para ver cómo se pagina cada dimensión.
 */
export function previewDraft(model: RecipeFormModel, sample = 2): DraftNode {
  const loops = new Set(
    model.dimensions
      .map((dimension) => dimension.repeatVariable)
      .filter((name): name is string => name !== null),
  );
  const variables = model.variables.map((variable) =>
    loops.has(variable.signalVariableName) &&
    isEditable(variable) &&
    recipeValueError(variable, sample) === null
      ? { ...variable, defaultValue: sample }
      : variable,
  );
  return createNode({ ...model, variables }, 1);
}

/** Añade las subrecetas que faltan para llegar al valor del bucle (nunca quita). */
function growChildren(
  model: RecipeFormModel,
  node: DraftNode,
  dimension: number,
  parentScope: ReadonlyMap<string, RecipeValue>,
  budget: Budget,
): DraftNode {
  const count = evaluateNode(model, dimension, node.values, parentScope).repeat?.count ?? null;
  if (count === null || node.subrecipes.length >= count) {
    return node;
  }
  const missing = Math.min(count - node.subrecipes.length, budget.remaining);
  budget.remaining -= missing;
  const added = Array.from({ length: missing }, () => createNode(model, dimension + 1, budget));
  return { ...node, subrecipes: [...node.subrecipes, ...added] };
}

/**
 * Árbol del formulario a partir de una receta guardada (o de ninguna): valores
 * iniciales donde no hay valor guardado, las subrecetas guardadas y las que
 * falten para llegar al bucle. Las que sobran no se quitan: la página avisa.
 */
export function draftFromRecipe(
  model: RecipeFormModel,
  source: { values: RecipeValueEntry[]; subrecipes?: RecipeNode[] } | null,
): DraftNode {
  const budget: Budget = { remaining: MAX_SUBRECIPES - countNodes(source?.subrecipes ?? []) };
  const build = (
    saved: { values: RecipeValueEntry[]; subrecipes?: RecipeNode[] } | null,
    dimension: number,
    parentScope: ReadonlyMap<string, RecipeValue>,
  ): DraftNode => {
    const values: DraftValues = {};
    for (const variable of variablesOf(model, dimension)) {
      if (isEditable(variable)) {
        values[variable.signalVariableName] = initialValue(variable);
      }
    }
    for (const entry of saved?.values ?? []) {
      if (entry.signalVariableName in values) {
        values[entry.signalVariableName] = entry.value;
      }
    }
    const scope = evaluateNode(model, dimension, values, parentScope).scope;
    const hasRepeat = !!dimensionInfo(model, dimension)?.repeatVariable;
    const node: DraftNode = {
      uid: uid(),
      values,
      subrecipes: hasRepeat
        ? (saved?.subrecipes ?? []).map((child) => build(child, dimension + 1, scope))
        : [],
    };
    return growChildren(model, node, dimension, parentScope, budget);
  };
  return build(source, 1, new Map());
}

function countNodes(nodes: readonly RecipeNode[]): number {
  return nodes.reduce((total, node) => total + 1 + countNodes(node.subrecipes ?? []), 0);
}

/** Número de subrecetas de un árbol del formulario, sumando todos los niveles. */
export function countSubrecipes(node: DraftNode): number {
  return node.subrecipes.reduce((total, child) => total + 1 + countSubrecipes(child), 0);
}

export function nodeAt(root: DraftNode, path: RecipePath): DraftNode | undefined {
  let node: DraftNode | undefined = root;
  for (const index of path) {
    node = node?.subrecipes[index];
  }
  return node;
}

/** Sustituye el nodo de `path` por lo que devuelve `change`, sin mutar el árbol. */
export function updateAt(
  root: DraftNode,
  path: RecipePath,
  change: (node: DraftNode) => DraftNode,
): DraftNode {
  if (path.length === 0) {
    return change(root);
  }
  const [index, ...rest] = path;
  return {
    ...root,
    subrecipes: root.subrecipes.map((child, position) =>
      position === index ? updateAt(child, rest, change) : child,
    ),
  };
}

/**
 * Cambia un valor. Si es la variable de bucle y el nuevo valor pide más
 * subrecetas, crea las que faltan con los valores por defecto. Bajar no quita
 * nada: para eso está `trimSubrecipes`, tras confirmarlo.
 */
export function setNodeValue(
  model: RecipeFormModel,
  root: DraftNode,
  path: RecipePath,
  name: string,
  value: RecipeValue | null,
): DraftNode {
  const parentScope = scopeAbove(model, root, path);
  const budget: Budget = { remaining: MAX_SUBRECIPES - countSubrecipes(root) };
  return updateAt(root, path, (node) =>
    growChildren(
      model,
      { ...node, values: { ...node.values, [name]: value } },
      path.length + 1,
      parentScope,
      budget,
    ),
  );
}

/** Valores que ve el nodo de `path` de sus antecesores. */
function scopeAbove(
  model: RecipeFormModel,
  root: DraftNode,
  path: RecipePath,
): ReadonlyMap<string, RecipeValue> {
  let scope: ReadonlyMap<string, RecipeValue> = new Map();
  let node = root;
  for (let depth = 0; depth < path.length; depth += 1) {
    scope = evaluateNode(model, depth + 1, node.values, scope).scope;
    node = node.subrecipes[path[depth]];
  }
  return scope;
}

/** Deja solo las primeras `count` subrecetas del nodo de `path` (tras confirmarlo). */
export function trimSubrecipes(root: DraftNode, path: RecipePath, count: number): DraftNode {
  return updateAt(root, path, (node) => ({ ...node, subrecipes: node.subrecipes.slice(0, count) }));
}

/** Copia en la subreceta de `path` los valores (y subrecetas) de la anterior. */
export function copyPrevious(root: DraftNode, path: RecipePath): DraftNode {
  const index = path.at(-1);
  if (index === undefined || index === 0) {
    return root;
  }
  const previous = nodeAt(root, [...path.slice(0, -1), index - 1]);
  if (!previous) {
    return root;
  }
  return updateAt(root, path, (node) => ({ ...cloneNode(previous), uid: node.uid }));
}

function cloneNode(node: DraftNode): DraftNode {
  return { uid: uid(), values: { ...node.values }, subrecipes: node.subrecipes.map(cloneNode) };
}

/** `true` si algún valor editable del nodo (o de sus subrecetas) tiene algo escrito. */
export function hasValues(node: DraftNode): boolean {
  return (
    Object.values(node.values).some((value) => value !== null && value !== '' && value !== false) ||
    node.subrecipes.some(hasValues)
  );
}

/**
 * Cuerpo de la petición: en cada nodo, los valores de las editables visibles en
 * el orden de la GVL (lo escrito en variables ocultas no se envía) y las
 * subrecetas solo donde hay bucle.
 */
export function toRecipeNode(model: RecipeFormModel, root: DraftNode): RecipeNode {
  const build = (
    node: DraftNode,
    dimension: number,
    parentScope: ReadonlyMap<string, RecipeValue>,
  ): RecipeNode => {
    const evaluation = evaluateNode(model, dimension, node.values, parentScope);
    return {
      values: variablesOf(model, dimension)
        .filter(
          (variable) => isEditable(variable) && evaluation.visible.has(variable.signalVariableName),
        )
        .map((variable) => ({
          signalVariableName: variable.signalVariableName,
          value: node.values[variable.signalVariableName] as RecipeValue,
        })),
      subrecipes: evaluation.repeat
        ? node.subrecipes.map((child) => build(child, dimension + 1, evaluation.scope))
        : [],
    };
  };
  return build(root, 1, new Map());
}

// ---------------------------------------------------------------------------
// Estado por subreceta, errores del Backend y búsqueda
// ---------------------------------------------------------------------------

export type SubrecipeStatus = 'complete' | 'errors' | 'empty';

/** Estado de una subreceta y de todo lo que contiene, para el paginador. */
export function subtreeStatus(
  states: readonly NodeState[],
  path: RecipePath,
  serverIssues: Readonly<Record<string, string>>,
): SubrecipeStatus {
  const prefix = pathKey(path);
  const inside = states.filter((state) => isWithin(state.path, path));
  const hasServerIssue = Object.keys(serverIssues).some((key) => {
    const keyPath = key.split('|')[0];
    return keyPath === prefix || keyPath.startsWith(`${prefix}.`);
  });
  const hasErrors =
    hasServerIssue ||
    inside.some((state) => Object.values(state.errors).some((error) => error !== null)) ||
    inside.some((state) => countMismatch(state) !== null);
  if (!hasErrors) {
    return 'complete';
  }
  return inside.some((state) => hasValues({ ...state.node, subrecipes: [] })) ? 'errors' : 'empty';
}

function isWithin(candidate: RecipePath, path: RecipePath): boolean {
  return path.every((index, depth) => candidate[depth] === index);
}

/** Si el bucle del nodo pide otro número de subrecetas que las que tiene. */
export function countMismatch(state: NodeState): { expected: number; actual: number } | null {
  const count = state.evaluation.repeat?.count ?? null;
  if (count === null || count === state.node.subrecipes.length) {
    return null;
  }
  return { expected: count, actual: state.node.subrecipes.length };
}

/** Clave de un problema: `ruta|variable` (o `ruta|` si es de la subreceta entera). */
export function issueKey(path: RecipePath, signalVariableName?: string): string {
  return `${pathKey(path)}|${signalVariableName ?? ''}`;
}

/** Problemas del Backend (`400 INVALID_RECIPE_VALUES`) por ruta y variable. */
export function mapValueIssues(issues: readonly RecipeValueIssue[]): Record<string, string> {
  return Object.fromEntries(
    issues.map((issue) => [
      issueKey(issue.path ?? [], issue.signalVariableName),
      treeIssueMessage(issue),
    ]),
  );
}

function treeIssueMessage(issue: RecipeValueIssue): string {
  switch (issue.reason) {
    case 'SUBRECIPE_COUNT_MISMATCH':
      return `Este valor pide ${issue.expected} y hay ${issue.actual}.`;
    case 'UNEXPECTED_SUBRECIPES':
      return 'Esta parte de la receta no admite subrecetas.';
    case 'TOO_MANY_SUBRECIPES':
      return `Una receta admite como mucho ${MAX_SUBRECIPES} subrecetas en total.`;
    case 'WRONG_DIMENSION':
      return 'Esta variable pertenece a otro nivel de la receta.';
    default:
      return issueMessage(issue);
  }
}

/** Primera ruta (en orden del árbol) con algún error, del cliente o del Backend. */
export function firstErrorPath(
  states: readonly NodeState[],
  serverIssues: Readonly<Record<string, string>>,
): RecipePath | null {
  const serverPaths = new Set(Object.keys(serverIssues).map((key) => key.split('|')[0]));
  const state = states.find(
    (candidate) =>
      serverPaths.has(pathKey(candidate.path)) ||
      Object.values(candidate.errors).some((error) => error !== null) ||
      countMismatch(candidate) !== null,
  );
  return state ? state.path : null;
}

/** Variables visibles que coinciden con la búsqueda, con la subreceta a la que pertenecen. */
export function searchTree(
  model: RecipeFormModel,
  states: readonly NodeState[],
  text: string,
  matches: (variable: RecipeVariable) => boolean,
): { variable: RecipeVariable; state: NodeState; breadcrumb: string }[] {
  if (!text) {
    return [];
  }
  const titles = new Map(states.map((state) => [pathKey(state.path), state.title]));
  return states.flatMap((state) =>
    variablesOf(model, state.dimension)
      .filter(
        (variable) =>
          state.evaluation.visible.has(variable.signalVariableName) && matches(variable),
      )
      .map((variable) => ({
        variable,
        state,
        breadcrumb: state.path
          .map((index, depth) => titles.get(pathKey(state.path.slice(0, depth + 1))) ?? '')
          .join(' › '),
      })),
  );
}
