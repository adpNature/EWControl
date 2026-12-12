import { ApiError } from '../../core/http/api-error.model';
import { writeValueError } from '../../write-packages/use-cases/write-package-rules';
import {
  ConditionGroup,
  RecipeConfigField,
  RecipeDimensionLayout,
  RecipeDimensionSettings,
  RecipeLayout,
  RecipeLayoutItem,
  RecipeLayoutItemType,
  RecipeTemplateImpact,
  RecipeTemplateIssue,
  RecipeTemplateRequest,
  RecipeTemplateVariable,
  RecipeVariableConfig,
  RecipeVariableMode,
  StaleTemplateConfig,
} from '../entities/recipe-template.model';
import {
  RecipeFormDimension,
  RecipeValue,
  RecipeVariable,
  RecipeVariableSet,
} from '../entities/recipe.model';
import {
  MAX_CONDITION_GROUPS,
  MAX_CONDITIONS_PER_GROUP,
  conditionIssue,
  findConditionCycle,
  referencedVariables,
} from './recipe-conditions';
import { recipeValueError, variableLabel } from './recipe-rules';

/**
 * Reglas de presentación del editor de la receta base
 * (docs/specs/26-receta-base.md y docs/specs/27-dimensiones-subrecetas.md).
 * Reflejan las del Backend para avisar antes de guardar; el Backend sigue
 * siendo la autoridad final.
 */

export const LAYOUT_COLUMNS = 12;
export const MAX_LAYOUT_TITLE_LENGTH = 80;
export const MAX_LAYOUT_TEXT_LENGTH = 300;
export const MAX_TEMPLATE_DECIMALS = 6;
export const MAX_TEMPLATE_STRING_LENGTH = 256;
export const MIN_TEMPLATE_OPTIONS = 2;
export const MAX_TEMPLATE_OPTIONS = 50;
export const MAX_DIMENSIONS = 4;
export const MIN_REPEAT_COUNT = 1;
export const MAX_REPEAT_COUNT = 50;
export const MAX_DIMENSION_NAME_LENGTH = 40;
export const DIMENSION_NUMBERS: readonly number[] = [1, 2, 3, 4];
/** Ancho con el que se coloca una variable que pasa a ser visible: tres por fila. */
const NEW_VARIABLE_SPAN = 4;

export const SPAN_OPTIONS: readonly { span: number; label: string }[] = [
  { span: 3, label: '25 %' },
  { span: 4, label: '33 %' },
  { span: 6, label: '50 %' },
  { span: 8, label: '66 %' },
  { span: 9, label: '75 %' },
  { span: 12, label: '100 %' },
];

export const MODE_OPTIONS: readonly {
  mode: RecipeVariableMode;
  label: string;
  description: string;
}[] = [
  {
    mode: 'EDITABLE',
    label: 'Editable',
    description: 'Quien crea la receta pone el valor.',
  },
  {
    mode: 'FIXED_VISIBLE',
    label: 'Fija y visible',
    description: 'Se ve en el formulario, pero no se puede cambiar.',
  },
  {
    mode: 'FIXED_HIDDEN',
    label: 'Fija y oculta',
    description: 'No se ve, pero su valor fijo llega a la máquina.',
  },
  {
    mode: 'HIDDEN',
    label: 'Oculta',
    description: 'No se ve ni llega a la máquina.',
  },
];

export function modeLabel(mode: RecipeVariableMode): string {
  return MODE_OPTIONS.find((option) => option.mode === mode)?.label ?? mode;
}

export function spanLabel(span: number): string {
  return SPAN_OPTIONS.find((option) => option.span === span)?.label ?? `${span}/12`;
}

export function isVisibleMode(mode: RecipeVariableMode): boolean {
  return mode === 'EDITABLE' || mode === 'FIXED_VISIBLE';
}

export function isFixedMode(mode: RecipeVariableMode): boolean {
  return mode === 'FIXED_VISIBLE' || mode === 'FIXED_HIDDEN';
}

const INTEGER_TYPES = ['SByte', 'Byte', 'Int16', 'UInt16', 'Int32', 'UInt32'];
const REAL_TYPES = ['Float', 'Double'];

export function isIntegerType(dataType: string): boolean {
  return INTEGER_TYPES.includes(dataType);
}

export function isNumericType(dataType: string): boolean {
  return isIntegerType(dataType) || REAL_TYPES.includes(dataType);
}

/** Nombre legible del tipo OPC UA para el administrador. */
export function dataTypeLabel(dataType: string): string {
  if (dataType === 'Boolean') {
    return 'Sí / No';
  }
  if (dataType === 'String') {
    return 'Texto';
  }
  if (isIntegerType(dataType)) {
    return `Entero (${dataType})`;
  }
  return REAL_TYPES.includes(dataType) ? `Decimal (${dataType})` : dataType;
}

const VISIBLE: readonly RecipeVariableMode[] = ['EDITABLE', 'FIXED_VISIBLE'];
const FIXED: readonly RecipeVariableMode[] = ['FIXED_VISIBLE', 'FIXED_HIDDEN'];
const ANY = () => true;

/** A qué tipos y modos aplica cada campo (spec 26, tabla "Configuración de una variable"). */
const FIELD_RULES: Record<
  RecipeConfigField,
  { type: (dataType: string) => boolean; modes: readonly RecipeVariableMode[] }
> = {
  label: { type: ANY, modes: VISIBLE },
  helpText: { type: ANY, modes: VISIBLE },
  unit: { type: isNumericType, modes: VISIBLE },
  decimals: { type: (dataType) => REAL_TYPES.includes(dataType), modes: ['EDITABLE'] },
  min: { type: isNumericType, modes: ['EDITABLE'] },
  max: { type: isNumericType, modes: ['EDITABLE'] },
  minLength: { type: (dataType) => dataType === 'String', modes: ['EDITABLE'] },
  maxLength: { type: (dataType) => dataType === 'String', modes: ['EDITABLE'] },
  booleanLabels: { type: (dataType) => dataType === 'Boolean', modes: VISIBLE },
  options: { type: isIntegerType, modes: VISIBLE },
  defaultValue: { type: ANY, modes: ['EDITABLE'] },
  fixedValue: { type: ANY, modes: FIXED },
  dimension: { type: ANY, modes: ['EDITABLE', 'FIXED_VISIBLE', 'FIXED_HIDDEN', 'HIDDEN'] },
  repeatsDimension: { type: isIntegerType, modes: VISIBLE },
  conditionGroups: { type: ANY, modes: VISIBLE },
  valueWhenHidden: { type: ANY, modes: VISIBLE },
};

const CONFIG_FIELDS = Object.keys(FIELD_RULES) as RecipeConfigField[];

export function fieldApplies(
  field: RecipeConfigField,
  dataType: string,
  mode: RecipeVariableMode,
): boolean {
  return FIELD_RULES[field].type(dataType) && FIELD_RULES[field].modes.includes(mode);
}

/**
 * Configuración con los campos que no aplican a su tipo y modo puestos a `null`
 * (`repeatsDimension` a `false`), sin grupos vacíos y sin valor cuando está
 * oculta si no hay condiciones (spec 27).
 */
export function applicableConfig(
  dataType: string,
  config: RecipeVariableConfig,
): RecipeVariableConfig {
  const result = { ...config };
  for (const field of CONFIG_FIELDS) {
    if (!fieldApplies(field, dataType, config.mode)) {
      (result as Record<RecipeConfigField, unknown>)[field] =
        field === 'repeatsDimension' ? false : null;
    }
  }
  result.dimension = config.dimension ?? 1;
  result.repeatsDimension = result.repeatsDimension ?? false;
  const groups = (result.conditionGroups ?? []).filter((group) => group.conditions.length > 0);
  result.conditionGroups = groups.length > 0 ? groups : null;
  if (result.conditionGroups === null) {
    result.valueWhenHidden = null;
  }
  return result;
}

/** Configuración de una variable con los campos de la spec 27 rellenos (respuestas antiguas). */
export function withDimensionDefaults(variable: RecipeTemplateVariable): RecipeTemplateVariable {
  return {
    ...variable,
    config: {
      ...variable.config,
      dimension: variable.config.dimension ?? 1,
      repeatsDimension: variable.config.repeatsDimension ?? false,
      conditionGroups: variable.config.conditionGroups ?? null,
      valueWhenHidden: variable.config.valueWhenHidden ?? null,
    },
  };
}

/**
 * Cambia el modo de una variable sin perder lo configurado (los campos que no
 * aplican se conservan en el borrador y se quitan al guardar). Al pasar a un
 * modo fijo sin valor fijo, propone el valor por defecto, y al revés.
 */
export function changeMode(
  variable: RecipeTemplateVariable,
  mode: RecipeVariableMode,
): RecipeTemplateVariable {
  const config = { ...variable.config, mode };
  if (isFixedMode(mode) && config.fixedValue === null) {
    config.fixedValue = config.defaultValue ?? emptyValueFor(variable.dataType);
  }
  if (mode === 'EDITABLE' && config.defaultValue === null && config.fixedValue !== null) {
    config.defaultValue = config.fixedValue;
  }
  return { ...variable, isUnconfigured: false, config };
}

/** Valor con el que empieza un control vacío: «No», texto vacío o sin valor. */
export function emptyValueFor(dataType: string): RecipeValue | null {
  if (dataType === 'Boolean') {
    return false;
  }
  return dataType === 'String' ? '' : null;
}

/**
 * Reglas efectivas de una variable configurada, como las verá el formulario de
 * recetas: rango propio (solo en editables), si no el del mapeo.
 */
export function previewVariable(variable: RecipeTemplateVariable): RecipeVariable {
  const config = applicableConfig(variable.dataType, variable.config);
  return {
    signalVariableName: variable.signalVariableName,
    dataType: variable.dataType,
    comment: variable.comment,
    min: config.min ?? variable.mappingMin,
    max: config.max ?? variable.mappingMax,
    mode: variable.config.mode === 'FIXED_VISIBLE' ? 'FIXED_VISIBLE' : 'EDITABLE',
    label: config.label,
    helpText: config.helpText,
    unit: config.unit,
    decimals: config.decimals,
    minLength: config.minLength,
    maxLength: config.maxLength,
    booleanLabels: config.booleanLabels,
    options: config.options,
    defaultValue: config.defaultValue,
    fixedValue: config.fixedValue,
    dimension: config.dimension,
    repeatsDimension: config.repeatsDimension,
    conditionGroups: config.conditionGroups,
  };
}

// ---------------------------------------------------------------------------
// Dimensiones (spec 27)
// ---------------------------------------------------------------------------

/** Nombre y variable de título de cada dimensión en el editor, por número. */
export type DimensionDrafts = Record<number, { name: string; titleVariable: string | null }>;

/** Filas del editor de cada dimensión, por número. */
export type DimensionRows = Record<number, EditorRow[]>;

export function defaultDimensionName(dimension: number): string {
  return `Dimensión ${dimension}`;
}

/** Dimensiones con alguna variable que llega al PLC (siempre la 1). */
export function usedDimensions(variables: readonly RecipeTemplateVariable[]): number[] {
  return [
    ...new Set([
      1,
      ...variables
        .filter((variable) => variable.config.mode !== 'HIDDEN')
        .map((variable) => variable.config.dimension),
    ]),
  ].sort((a, b) => a - b);
}

/** Variable de bucle de cada dimensión (la primera, si hay varias marcadas). */
export function repeatVariables(variables: readonly RecipeTemplateVariable[]): Map<number, string> {
  const result = new Map<number, string>();
  for (const variable of variables) {
    const config = applicableConfig(variable.dataType, variable.config);
    if (config.repeatsDimension && !result.has(config.dimension)) {
      result.set(config.dimension, variable.signalVariableName);
    }
  }
  return result;
}

/** Cuántas variables (de cualquier modo) hay en cada dimensión. */
export function dimensionCounts(variables: readonly RecipeTemplateVariable[]): Map<number, number> {
  const counts = new Map<number, number>();
  for (const variable of variables) {
    counts.set(variable.config.dimension, (counts.get(variable.config.dimension) ?? 0) + 1);
  }
  return counts;
}

export function toDimensionDrafts(settings: readonly RecipeDimensionSettings[]): DimensionDrafts {
  return Object.fromEntries(
    settings.map((entry) => [
      entry.number,
      { name: entry.name, titleVariable: entry.titleVariable },
    ]),
  );
}

export function toDimensionRows(layouts: readonly RecipeDimensionLayout[]): DimensionRows {
  return Object.fromEntries(layouts.map((layout) => [layout.dimension, toEditorRows(layout)]));
}

/** Disposición de cada dimensión para la API (vacías incluidas, sin las que no tienen filas de más). */
export function toLayouts(rows: DimensionRows): RecipeDimensionLayout[] {
  return Object.keys(rows)
    .map(Number)
    .sort((a, b) => a - b)
    .map((dimension) => ({ dimension, ...toLayout(rows[dimension] ?? []) }))
    .filter((layout) => layout.dimension === 1 || layout.rows.length > 0);
}

/**
 * Mantiene la disposición al cambiar una variable: la que deja de verse se
 * quita, la que pasa a verse se coloca al final de la cuadrícula de su
 * dimensión y la que cambia de dimensión se mueve de una a otra.
 */
export function syncPlacement(
  rows: DimensionRows,
  previous: RecipeTemplateVariable,
  next: RecipeTemplateVariable,
): DimensionRows {
  const name = next.signalVariableName;
  const wasVisible = isVisibleMode(previous.config.mode);
  const isVisible = isVisibleMode(next.config.mode);
  const from = previous.config.dimension;
  const to = next.config.dimension;
  if (wasVisible === isVisible && (from === to || !isVisible)) {
    return rows;
  }
  const result = { ...rows };
  if (wasVisible) {
    result[from] = removeVariable(result[from] ?? [], name);
  }
  if (isVisible) {
    result[to] = placeVariable(result[to] ?? [], name);
  }
  return result;
}

/** Dimensiones del formulario (para la vista previa): número, nombre, título y bucle. */
export function formDimensions(
  variables: readonly RecipeTemplateVariable[],
  drafts: DimensionDrafts,
): RecipeFormDimension[] {
  const repeats = repeatVariables(variables);
  return usedDimensions(variables).map((dimension) => ({
    number: dimension,
    name:
      dimension === 1 ? null : drafts[dimension]?.name.trim() || defaultDimensionName(dimension),
    titleVariable: dimension === 1 ? null : (drafts[dimension]?.titleVariable ?? null),
    repeatVariable: repeats.get(dimension) ?? null,
  }));
}

/**
 * Variables a las que puede referirse una condición de `variable`: visibles,
 * de su dimensión o de una anterior, y distintas de ella. Los ciclos se
 * señalan al validar, no aquí.
 */
export function conditionCandidatesFor(
  variables: readonly RecipeTemplateVariable[],
  variable: RecipeTemplateVariable,
): RecipeTemplateVariable[] {
  return variables.filter(
    (candidate) =>
      candidate.signalVariableName !== variable.signalVariableName &&
      isVisibleMode(candidate.config.mode) &&
      candidate.config.dimension <= variable.config.dimension,
  );
}

/** Variables de las que depende cada una por sus condiciones (sin autorreferencias). */
export function conditionDependencies(
  variables: readonly RecipeTemplateVariable[],
): Map<string, string[]> {
  return new Map(
    variables
      .filter((variable) => isVisibleMode(variable.config.mode))
      .map((variable) => [
        variable.signalVariableName,
        referencedVariables(variable.config.conditionGroups).filter(
          (name) => name !== variable.signalVariableName,
        ),
      ]),
  );
}

/** Texto de un ciclo: «A → B → A», con los nombres visibles. */
export function cycleText(
  cycle: readonly string[],
  variables: readonly RecipeTemplateVariable[],
): string {
  const byName = new Map(variables.map((variable) => [variable.signalVariableName, variable]));
  return cycle
    .map((name) => {
      const variable = byName.get(name);
      return variable
        ? variableLabel({ signalVariableName: name, label: variable.config.label })
        : name;
    })
    .join(' → ');
}

// ---------------------------------------------------------------------------
// Disposición en el editor: filas y elementos con un id estable para pintar,
// arrastrar y asociar errores.
// ---------------------------------------------------------------------------

export interface EditorItem extends RecipeLayoutItem {
  uid: string;
}

export interface EditorRow {
  uid: string;
  items: EditorItem[];
}

let nextUid = 0;

function uid(prefix: string): string {
  nextUid += 1;
  return `${prefix}-${nextUid}`;
}

export function toEditorRows(layout: RecipeLayout): EditorRow[] {
  return layout.rows.map((row) => ({
    uid: uid('row'),
    items: row.items.map((item) => ({ ...item, uid: uid('item') })),
  }));
}

/** Disposición para la API: sin ids, sin filas vacías y cada elemento solo con sus campos. */
export function toLayout(rows: readonly EditorRow[]): RecipeLayout {
  return {
    rows: rows
      .filter((row) => row.items.length > 0)
      .map((row) => ({
        items: row.items.map((item): RecipeLayoutItem => {
          if (item.type === 'VARIABLE') {
            return {
              type: 'VARIABLE',
              span: item.span,
              signalVariableName: item.signalVariableName,
            };
          }
          if (item.type === 'SPACER') {
            return { type: 'SPACER', span: item.span };
          }
          return { type: item.type, span: item.span, text: (item.text ?? '').trim() };
        }),
      })),
  };
}

export function rowWidth(row: Pick<EditorRow, 'items'>): number {
  return row.items.reduce((total, item) => total + item.span, 0);
}

/** Coloca una variable al final: en la última fila si cabe, si no en una fila nueva. */
export function placeVariable(rows: readonly EditorRow[], name: string): EditorRow[] {
  if (rows.some((row) => row.items.some((item) => item.signalVariableName === name))) {
    return [...rows];
  }
  const item: EditorItem = {
    uid: uid('item'),
    type: 'VARIABLE',
    span: NEW_VARIABLE_SPAN,
    signalVariableName: name,
  };
  const last = rows.at(-1);
  if (last && rowWidth(last) + NEW_VARIABLE_SPAN <= LAYOUT_COLUMNS) {
    return [...rows.slice(0, -1), { ...last, items: [...last.items, item] }];
  }
  return [...rows, { uid: uid('row'), items: [item] }];
}

/** Quita una variable de la disposición; las filas que se quedan vacías desaparecen. */
export function removeVariable(rows: readonly EditorRow[], name: string): EditorRow[] {
  return dropEmptyRows(
    rows.map((row) => ({
      ...row,
      items: row.items.filter((item) => item.signalVariableName !== name),
    })),
  );
}

function dropEmptyRows(rows: EditorRow[]): EditorRow[] {
  return rows.filter((row) => row.items.length > 0);
}

/** Mueve un elemento a la izquierda (`-1`) o a la derecha (`+1`) dentro de su fila. */
export function moveWithinRow(
  rows: readonly EditorRow[],
  rowIndex: number,
  itemIndex: number,
  delta: -1 | 1,
): EditorRow[] {
  const target = itemIndex + delta;
  const row = rows[rowIndex];
  if (!row || target < 0 || target >= row.items.length) {
    return [...rows];
  }
  const items = [...row.items];
  [items[itemIndex], items[target]] = [items[target], items[itemIndex]];
  return rows.map((candidate, index) => (index === rowIndex ? { ...row, items } : candidate));
}

/**
 * Mueve un elemento a la fila de arriba (`-1`, al final) o de abajo (`+1`, al
 * principio). Si no hay fila en esa dirección, crea una.
 */
export function moveToAdjacentRow(
  rows: readonly EditorRow[],
  rowIndex: number,
  itemIndex: number,
  delta: -1 | 1,
): EditorRow[] {
  const item = rows[rowIndex]?.items[itemIndex];
  if (!item) {
    return [...rows];
  }
  const result = rows.map((row) => ({ ...row, items: [...row.items] }));
  result[rowIndex].items.splice(itemIndex, 1);
  const targetIndex = rowIndex + delta;
  if (targetIndex < 0) {
    result.unshift({ uid: uid('row'), items: [item] });
  } else if (targetIndex >= result.length) {
    result.push({ uid: uid('row'), items: [item] });
  } else if (delta < 0) {
    result[targetIndex].items.push(item);
  } else {
    result[targetIndex].items.unshift(item);
  }
  return dropEmptyRows(result);
}

/** Mueve un elemento a otra fila y posición (arrastrar y soltar). `toRow === rows.length` crea una fila. */
export function transferItem(
  rows: readonly EditorRow[],
  from: { row: number; index: number },
  to: { row: number; index: number },
): EditorRow[] {
  const item = rows[from.row]?.items[from.index];
  if (!item) {
    return [...rows];
  }
  const result = rows.map((row) => ({ ...row, items: [...row.items] }));
  result[from.row].items.splice(from.index, 1);
  if (to.row >= result.length) {
    result.push({ uid: uid('row'), items: [item] });
  } else {
    result[to.row].items.splice(to.index, 0, item);
  }
  return dropEmptyRows(result);
}

export function moveRow(rows: readonly EditorRow[], rowIndex: number, delta: -1 | 1): EditorRow[] {
  const target = rowIndex + delta;
  if (target < 0 || target >= rows.length) {
    return [...rows];
  }
  const result = [...rows];
  [result[rowIndex], result[target]] = [result[target], result[rowIndex]];
  return result;
}

export function updateItem(
  rows: readonly EditorRow[],
  itemUid: string,
  changes: Partial<RecipeLayoutItem>,
): EditorRow[] {
  return rows.map((row) => ({
    ...row,
    items: row.items.map((item) => (item.uid === itemUid ? { ...item, ...changes } : item)),
  }));
}

/** Quita un título, texto o hueco (las variables se ocultan desde «Variables»). */
export function removeItem(rows: readonly EditorRow[], itemUid: string): EditorRow[] {
  return dropEmptyRows(
    rows.map((row) => ({
      ...row,
      items: row.items.filter((item) => item.uid !== itemUid || item.type === 'VARIABLE'),
    })),
  );
}

/**
 * Añade un elemento: un título o un texto en una fila nueva a todo el ancho,
 * y un hueco en la última fila si cabe (si no, en una nueva).
 */
export function addItem(
  rows: readonly EditorRow[],
  type: Exclude<RecipeLayoutItemType, 'VARIABLE'>,
): EditorRow[] {
  if (type === 'SPACER') {
    const item: EditorItem = { uid: uid('item'), type, span: 3 };
    const last = rows.at(-1);
    if (last && rowWidth(last) + item.span <= LAYOUT_COLUMNS) {
      return [...rows.slice(0, -1), { ...last, items: [...last.items, item] }];
    }
    return [...rows, { uid: uid('row'), items: [item] }];
  }
  const text = type === 'TITLE' ? 'Nueva sección' : '';
  return [...rows, { uid: uid('row'), items: [{ uid: uid('item'), type, span: 12, text }] }];
}

// ---------------------------------------------------------------------------
// Guardado, vista previa y validación en el cliente.
// ---------------------------------------------------------------------------

/** Cuerpo de `PUT …/recipe-template` y de `…/impact`. */
export function toTemplateRequest(
  variables: readonly RecipeTemplateVariable[],
  rows: DimensionRows,
  drafts: DimensionDrafts = {},
): RecipeTemplateRequest {
  return {
    variables: variables.map((variable) => ({
      signalVariableName: variable.signalVariableName,
      ...applicableConfig(variable.dataType, variable.config),
      ...trimmedTexts(variable.config),
    })),
    dimensions: usedDimensions(variables)
      .filter((dimension) => dimension > 1)
      .map((dimension) => ({
        number: dimension,
        name: (drafts[dimension]?.name ?? defaultDimensionName(dimension)).trim(),
        titleVariable: drafts[dimension]?.titleVariable ?? null,
      })),
    layouts: toLayouts(rows),
  };
}

function trimmedTexts(config: RecipeVariableConfig): Partial<RecipeVariableConfig> {
  const visible = isVisibleMode(config.mode);
  const text = (value: string | null) => (value?.trim() ? value.trim() : null);
  return visible
    ? {
        label: text(config.label),
        helpText: text(config.helpText),
        unit: config.unit ? text(config.unit) : null,
      }
    : {};
}

/** Lo que verá el formulario de recetas con el borrador actual (pestaña «Vista previa»). */
export function previewVariableSet(
  variables: readonly RecipeTemplateVariable[],
  rows: DimensionRows,
  drafts: DimensionDrafts = {},
): RecipeVariableSet {
  const visible = variables.filter((variable) => isVisibleMode(variable.config.mode));
  return {
    category: null,
    variables: visible.map(previewVariable),
    excludedCount: 0,
    dimensions: formDimensions(variables, drafts),
    layouts: Object.keys(rows).map((dimension) => ({
      dimension: Number(dimension),
      ...toLayout(rows[Number(dimension)] ?? []),
    })),
    hiddenCount: variables.length - visible.length,
    isTemplateValid: true,
  };
}

/** Cuántas variables hay en cada modo (resumen de la cabecera). */
export function modeCounts(
  variables: readonly RecipeTemplateVariable[],
): Record<RecipeVariableMode, number> {
  const counts = Object.fromEntries(MODE_OPTIONS.map((option) => [option.mode, 0])) as Record<
    RecipeVariableMode,
    number
  >;
  for (const variable of variables) {
    counts[variable.config.mode] += 1;
  }
  return counts;
}

export type FieldErrors = Partial<Record<RecipeConfigField, string>>;

export interface TemplateErrors {
  /** Por variable y campo. */
  variables: Record<string, FieldErrors>;
  /** Por variable y condición (`grupo.condición`), para marcar la condición concreta (spec 27). */
  conditions: Record<string, Record<string, string>>;
  /** Por fila (id del editor). */
  rows: Record<string, string>;
  /** Por elemento (id del editor). */
  items: Record<string, string>;
  /** Errores generales de la disposición (p. ej. variables sin colocar). */
  layout: string[];
  /** Por dimensión: nombre, variable de título y disposición (spec 27). */
  dimensions: Record<number, string[]>;
}

export function emptyErrors(): TemplateErrors {
  return { variables: {}, conditions: {}, rows: {}, items: {}, layout: [], dimensions: {} };
}

export function variableErrorCount(errors: TemplateErrors): number {
  return Object.values(errors.variables).reduce(
    (total, fields) => total + Object.keys(fields).length,
    0,
  );
}

export function layoutErrorCount(errors: TemplateErrors): number {
  return (
    Object.keys(errors.rows).length +
    Object.keys(errors.items).length +
    errors.layout.length +
    Object.values(errors.dimensions).reduce((total, messages) => total + messages.length, 0)
  );
}

function addDimensionError(errors: TemplateErrors, dimension: number, message: string): void {
  errors.dimensions[dimension] = [...(errors.dimensions[dimension] ?? []), message];
}

/**
 * Valida el borrador antes de guardar (specs 26 y 27, mismas reglas que el
 * Backend): valores fijos y por defecto, rangos, longitudes, decimales,
 * opciones, bucles, condiciones, dimensiones y la disposición de cada una.
 */
export function validateTemplateDraft(
  variables: readonly RecipeTemplateVariable[],
  rows: DimensionRows,
  drafts: DimensionDrafts = {},
): TemplateErrors {
  const errors = emptyErrors();
  for (const variable of variables) {
    const fieldErrors = validateVariable(variable);
    if (Object.keys(fieldErrors).length > 0) {
      errors.variables[variable.signalVariableName] = fieldErrors;
    }
  }
  validateConditions(variables, errors);
  validateDimensions(variables, drafts, errors);
  for (const dimension of Object.keys(rows).map(Number)) {
    validateRows(variables, rows[dimension] ?? [], dimension, errors);
  }
  for (const variable of variables) {
    const placed = (rows[variable.config.dimension] ?? []).some((row) =>
      row.items.some((item) => item.signalVariableName === variable.signalVariableName),
    );
    if (isVisibleMode(variable.config.mode) && !placed) {
      errors.layout.push(
        `Falta colocar «${variableLabel(labelSource(variable))}» en ${dimensionText(variable.config.dimension, drafts)}.`,
      );
    }
  }
  return errors;
}

/** «la receta» o «Dimensión 2 · Bobinado». */
export function dimensionText(dimension: number, drafts: DimensionDrafts): string {
  if (dimension === 1) {
    return 'la receta';
  }
  const name = drafts[dimension]?.name.trim();
  return name ? `Dimensión ${dimension} · ${name}` : defaultDimensionName(dimension);
}

function setFieldError(
  errors: TemplateErrors,
  name: string,
  field: RecipeConfigField,
  message: string,
): void {
  if (!errors.variables[name]?.[field]) {
    errors.variables[name] = { ...errors.variables[name], [field]: message };
  }
}

/**
 * Condiciones (spec 27, "Condiciones"): como mucho 5 grupos de 1 a 10
 * condiciones; cada una sobre una variable visible de su dimensión o anterior,
 * con un operador y un valor válidos; sin ciclos; y con condiciones, un valor
 * cuando está oculta válido.
 */
function validateConditions(
  variables: readonly RecipeTemplateVariable[],
  errors: TemplateErrors,
): void {
  const byName = new Map(variables.map((variable) => [variable.signalVariableName, variable]));
  for (const variable of variables) {
    const config = applicableConfig(variable.dataType, variable.config);
    const groups = variable.config.conditionGroups ?? [];
    if (!isVisibleMode(config.mode) || groups.length === 0) {
      continue;
    }
    const name = variable.signalVariableName;
    if (groups.length > MAX_CONDITION_GROUPS) {
      setFieldError(
        errors,
        name,
        'conditionGroups',
        `Como mucho ${MAX_CONDITION_GROUPS} alternativas.`,
      );
    }
    groups.forEach((group, groupIndex) => {
      if (group.conditions.length > MAX_CONDITIONS_PER_GROUP) {
        setFieldError(
          errors,
          name,
          'conditionGroups',
          `Como mucho ${MAX_CONDITIONS_PER_GROUP} condiciones por alternativa.`,
        );
      }
      group.conditions.forEach((condition, conditionIndex) => {
        const message = conditionReferenceError(variable, condition, byName);
        if (message) {
          errors.conditions[name] = {
            ...errors.conditions[name],
            [`${groupIndex}.${conditionIndex}`]: message,
          };
          setFieldError(errors, name, 'conditionGroups', 'Revisa las condiciones marcadas.');
        }
      });
    });
    if (config.conditionGroups && config.valueWhenHidden === null) {
      setFieldError(errors, name, 'valueWhenHidden', 'Con condiciones, este valor es obligatorio.');
    } else if (config.conditionGroups) {
      const error = recipeValueError(previewVariable(variable), config.valueWhenHidden);
      if (error) {
        setFieldError(errors, name, 'valueWhenHidden', error);
      }
    }
  }
  const cycle = findConditionCycle(conditionDependencies(variables));
  if (cycle) {
    const text = `Esta condición crea un ciclo: ${cycleText(cycle, variables)}.`;
    for (const name of new Set(cycle)) {
      errors.variables[name] = { ...errors.variables[name], conditionGroups: text };
    }
  }
}

/** Problema de una condición, en el texto que verá el administrador, o `null`. */
export function conditionReferenceError(
  variable: RecipeTemplateVariable,
  condition: ConditionGroup['conditions'][number],
  byName: ReadonlyMap<string, RecipeTemplateVariable>,
): string | null {
  if (condition.signalVariableName === variable.signalVariableName) {
    return 'Una variable no puede depender de sí misma.';
  }
  const referenced = byName.get(condition.signalVariableName);
  if (!referenced) {
    return 'Elige una variable.';
  }
  if (!isVisibleMode(referenced.config.mode)) {
    return 'Esa variable no se ve en el formulario: elige una editable o fija y visible.';
  }
  if (referenced.config.dimension > variable.config.dimension) {
    return 'Esa variable está en una dimensión posterior.';
  }
  const issue = conditionIssue(condition, previewVariable(referenced));
  if (issue === 'OPERATOR_NOT_APPLICABLE') {
    return 'Ese operador no aplica al tipo de la variable.';
  }
  return issue === 'INVALID_VALUE' ? 'El valor no es válido para esa variable.' : null;
}

/**
 * Bucles y dimensiones (spec 27): una variable de bucle por dimensión, con
 * dimensión siguiente y variables visibles en ella; dimensiones consecutivas;
 * nombre de cada dimensión repetida y variable de título válida.
 */
function validateDimensions(
  variables: readonly RecipeTemplateVariable[],
  drafts: DimensionDrafts,
  errors: TemplateErrors,
): void {
  const reaching = variables.filter((variable) => variable.config.mode !== 'HIDDEN');
  const repeatByDimension = new Map<number, string>();
  for (const variable of reaching) {
    const config = applicableConfig(variable.dataType, variable.config);
    if (!config.repeatsDimension) {
      continue;
    }
    const name = variable.signalVariableName;
    const existing = repeatByDimension.get(config.dimension);
    if (existing) {
      setFieldError(
        errors,
        name,
        'repeatsDimension',
        `Ya repite la dimensión ${config.dimension + 1}: «${existing}».`,
      );
      continue;
    }
    repeatByDimension.set(config.dimension, name);
    if (
      config.dimension < MAX_DIMENSIONS &&
      !variables.some(
        (other) =>
          other.config.dimension === config.dimension + 1 && isVisibleMode(other.config.mode),
      )
    ) {
      setFieldError(
        errors,
        name,
        'repeatsDimension',
        `La dimensión ${config.dimension + 1} no tiene ninguna variable visible.`,
      );
    }
  }
  for (const variable of reaching) {
    const dimension = variable.config.dimension;
    if (dimension > 1 && !repeatByDimension.has(dimension - 1)) {
      setFieldError(
        errors,
        variable.signalVariableName,
        'dimension',
        `La dimensión ${dimension - 1} no tiene variable de bucle: marca una con «Repite la dimensión ${dimension}».`,
      );
    }
  }
  for (const dimension of usedDimensions(variables).filter((number) => number > 1)) {
    const draft = drafts[dimension];
    const name = (draft?.name ?? defaultDimensionName(dimension)).trim();
    if (!name) {
      addDimensionError(errors, dimension, 'Escribe el nombre de la subreceta.');
    } else if (name.length > MAX_DIMENSION_NAME_LENGTH) {
      addDimensionError(errors, dimension, `Máximo ${MAX_DIMENSION_NAME_LENGTH} caracteres.`);
    }
    const title = draft?.titleVariable;
    if (title) {
      const variable = variables.find((candidate) => candidate.signalVariableName === title);
      const config = variable ? applicableConfig(variable.dataType, variable.config) : null;
      if (
        !config ||
        config.dimension !== dimension ||
        !isVisibleMode(config.mode) ||
        config.conditionGroups !== null
      ) {
        addDimensionError(
          errors,
          dimension,
          'La variable para el título debe ser visible, de esta dimensión y sin condiciones.',
        );
      }
    }
  }
}

function validateRows(
  variables: readonly RecipeTemplateVariable[],
  rows: readonly EditorRow[],
  dimension: number,
  errors: TemplateErrors,
): void {
  const byName = new Map(variables.map((variable) => [variable.signalVariableName, variable]));
  for (const row of rows) {
    if (rowWidth(row) > LAYOUT_COLUMNS) {
      errors.rows[row.uid] =
        'Esta fila ocupa más del 100 %. Reduce algún ancho o mueve un elemento.';
    }
    for (const item of row.items) {
      if (item.type === 'TITLE' || item.type === 'TEXT') {
        const limit = item.type === 'TITLE' ? MAX_LAYOUT_TITLE_LENGTH : MAX_LAYOUT_TEXT_LENGTH;
        const text = (item.text ?? '').trim();
        if (!text) {
          errors.items[item.uid] =
            item.type === 'TITLE' ? 'Escribe el título.' : 'Escribe el texto.';
        } else if (text.length > limit) {
          errors.items[item.uid] = `Máximo ${limit} caracteres.`;
        }
      }
      if (item.type === 'VARIABLE') {
        const variable = byName.get(item.signalVariableName ?? '');
        if (variable && variable.config.dimension !== dimension) {
          errors.items[item.uid] = 'Esta variable está en otra dimensión.';
        }
      }
    }
  }
}

function labelSource(variable: RecipeTemplateVariable) {
  return { signalVariableName: variable.signalVariableName, label: variable.config.label };
}

function validateVariable(variable: RecipeTemplateVariable): FieldErrors {
  const errors: FieldErrors = {};
  const config = applicableConfig(variable.dataType, variable.config);
  const typeError = (value: number) => writeValueError({ dataType: variable.dataType }, value);

  for (const field of ['min', 'max'] as const) {
    const value = config[field];
    if (value === null) {
      continue;
    }
    if (Number.isNaN(value) || typeError(value)) {
      errors[field] = 'Fuera del rango que admite el tipo.';
    } else if (
      (variable.mappingMin !== null && value < variable.mappingMin) ||
      (variable.mappingMax !== null && value > variable.mappingMax)
    ) {
      errors[field] =
        `Debe estar dentro de los límites del mapeo (${limitsText(variable.mappingMin, variable.mappingMax)}).`;
    }
  }
  if (
    config.min !== null &&
    config.max !== null &&
    !errors.min &&
    !errors.max &&
    config.min > config.max
  ) {
    errors.max = 'El máximo no puede ser menor que el mínimo.';
  }
  const isLength = (value: number | null) =>
    value === null ||
    (Number.isInteger(value) && value >= 0 && value <= MAX_TEMPLATE_STRING_LENGTH);
  if (!isLength(config.minLength)) {
    errors.minLength = `Entre 0 y ${MAX_TEMPLATE_STRING_LENGTH}.`;
  }
  if (!isLength(config.maxLength)) {
    errors.maxLength = `Entre 0 y ${MAX_TEMPLATE_STRING_LENGTH}.`;
  } else if (
    config.minLength !== null &&
    config.maxLength !== null &&
    !errors.minLength &&
    config.minLength > config.maxLength
  ) {
    errors.maxLength = 'No puede ser menor que la longitud mínima.';
  }
  if (
    config.decimals !== null &&
    !(
      Number.isInteger(config.decimals) &&
      config.decimals >= 0 &&
      config.decimals <= MAX_TEMPLATE_DECIMALS
    )
  ) {
    errors.decimals = `Entre 0 y ${MAX_TEMPLATE_DECIMALS}.`;
  }
  if (
    config.booleanLabels &&
    (!config.booleanLabels.falseLabel.trim() || !config.booleanLabels.trueLabel.trim())
  ) {
    errors.booleanLabels = 'Escribe los dos textos o quítalos.';
  }
  if (config.options) {
    const optionError = validateOptions(variable, config);
    if (optionError) {
      errors.options = optionError;
    }
  }
  const rules = rulesWithoutBrokenFields(variable, errors);
  if (config.defaultValue !== null) {
    const error = recipeValueError(rules, config.defaultValue);
    if (error) {
      errors.defaultValue = error;
    }
  }
  if (isFixedMode(config.mode)) {
    const error = recipeValueError(rules, config.fixedValue);
    if (error) {
      errors.fixedValue = config.fixedValue === null ? 'Un valor fijo es obligatorio.' : error;
    }
  }
  const repeatError = repeatVariableError(variable, config);
  if (repeatError) {
    errors.repeatsDimension = repeatError;
  }
  return errors;
}

/** Variable de bucle (spec 27): rango entre 1 y 50, sin condiciones y con dimensión siguiente. */
function repeatVariableError(
  variable: RecipeTemplateVariable,
  config: RecipeVariableConfig,
): string | null {
  if (!config.repeatsDimension) {
    return null;
  }
  if (config.dimension >= MAX_DIMENSIONS) {
    return `La dimensión ${MAX_DIMENSIONS} no puede repetir otra: es la última.`;
  }
  if (config.conditionGroups) {
    return 'La variable de bucle no puede tener condiciones.';
  }
  const range = `entre ${MIN_REPEAT_COUNT} y ${MAX_REPEAT_COUNT}`;
  if (config.mode === 'FIXED_VISIBLE') {
    const value = config.fixedValue;
    return typeof value === 'number' && value >= MIN_REPEAT_COUNT && value <= MAX_REPEAT_COUNT
      ? null
      : `El valor fijo de un bucle debe estar ${range}.`;
  }
  const min = config.min ?? variable.mappingMin;
  const max = config.max ?? variable.mappingMax;
  if (min === null || max === null) {
    return `Pon un mínimo y un máximo ${range}.`;
  }
  return min >= MIN_REPEAT_COUNT && max <= MAX_REPEAT_COUNT
    ? null
    : `El mínimo y el máximo deben estar ${range}.`;
}

function rulesWithoutBrokenFields(
  variable: RecipeTemplateVariable,
  errors: FieldErrors,
): RecipeVariable {
  const rules = previewVariable(variable);
  return {
    ...rules,
    min: errors.min ? variable.mappingMin : rules.min,
    max: errors.max ? variable.mappingMax : rules.max,
    options: errors.options ? null : rules.options,
    decimals: errors.decimals ? null : rules.decimals,
    minLength: errors.minLength ? null : rules.minLength,
    maxLength: errors.maxLength ? null : rules.maxLength,
  };
}

function validateOptions(
  variable: RecipeTemplateVariable,
  config: RecipeVariableConfig,
): string | null {
  const options = config.options ?? [];
  if (options.length < MIN_TEMPLATE_OPTIONS) {
    return `Añade al menos ${MIN_TEMPLATE_OPTIONS} opciones o quita la lista.`;
  }
  if (options.length > MAX_TEMPLATE_OPTIONS) {
    return `Como mucho ${MAX_TEMPLATE_OPTIONS} opciones.`;
  }
  if (options.some((option) => !option.label.trim())) {
    return 'Todas las opciones necesitan un texto.';
  }
  if (new Set(options.map((option) => option.value)).size !== options.length) {
    return 'Hay valores repetidos.';
  }
  const rules = { ...previewVariable(variable), options: null };
  const invalid = options.find((option) => recipeValueError(rules, option.value) !== null);
  return invalid ? `El valor ${invalid.value} no es válido para esta variable.` : null;
}

function limitsText(min: number | null, max: number | null): string {
  if (min !== null && max !== null) {
    return `${min} a ${max}`;
  }
  return min !== null ? `mínimo ${min}` : `máximo ${max}`;
}

const RANGE_REASONS: ReadonlyMap<string, string> = new Map([
  ['MIN_GREATER_THAN_MAX', 'El máximo no puede ser menor que el mínimo.'],
  ['OUT_OF_TYPE_RANGE', 'Fuera del rango que admite el tipo.'],
  ['OUT_OF_MAPPING_RANGE', 'Fuera de los límites del mapeo.'],
]);

const ISSUE_MESSAGES: ReadonlyMap<string, string> = new Map([
  ['MISSING', 'Falta configurar esta variable.'],
  ['NOT_A_RECIPE_VARIABLE', 'Ya no es una variable de la receta.'],
  ['DUPLICATED', 'Variable repetida.'],
  ['NOT_APPLICABLE', 'Este ajuste no aplica a la variable.'],
  ['FIXED_VALUE_REQUIRED', 'Un valor fijo es obligatorio.'],
  ['INVALID_LENGTH', 'Longitud no válida.'],
  ['INVALID_DECIMALS', `Entre 0 y ${MAX_TEMPLATE_DECIMALS}.`],
  ['INVALID_OPTIONS', 'Revisa las opciones.'],
  ['INVALID_DEFAULT_VALUE', 'El valor por defecto no cumple las reglas.'],
  ['INVALID_FIXED_VALUE', 'El valor fijo no cumple las reglas.'],
  ['EMPTY_ROW', 'Fila vacía.'],
  ['ROW_TOO_WIDE', 'Esta fila ocupa más del 100 %.'],
  ['INVALID_SPAN', 'Ancho no permitido.'],
  ['TEXT_REQUIRED', 'Escribe el texto.'],
  ['TEXT_TOO_LONG', 'Texto demasiado largo.'],
  ['VARIABLE_NOT_VISIBLE', 'Esta variable está oculta: no puede estar en la disposición.'],
  ['VARIABLE_REPEATED', 'Variable repetida en la disposición.'],
  ['TOO_MANY_ROWS', 'Demasiadas filas.'],
  ['WRONG_DIMENSION_LAYOUT', 'Esta variable está en otra dimensión.'],
  ['INVALID_DIMENSION', `La dimensión debe estar entre 1 y ${MAX_DIMENSIONS}.`],
  ['DIMENSION_GAP', 'La dimensión anterior no tiene variable de bucle.'],
  ['EMPTY_DIMENSION', 'La dimensión siguiente no tiene ninguna variable visible.'],
  ['DUPLICATED_REPEAT_VARIABLE', 'Solo puede haber una variable de bucle por dimensión.'],
  ['INVALID_CONDITION_GROUPS', 'Revisa las alternativas: ni vacías ni demasiadas.'],
  ['WHEN_HIDDEN_VALUE_REQUIRED', 'Con condiciones, este valor es obligatorio.'],
  ['INVALID_WHEN_HIDDEN_VALUE', 'El valor cuando está oculta no cumple las reglas.'],
  ['DIMENSION_NAME_REQUIRED', 'Escribe el nombre de la subreceta.'],
  ['DIMENSION_NAME_TOO_LONG', `Máximo ${MAX_DIMENSION_NAME_LENGTH} caracteres.`],
  [
    'INVALID_TITLE_VARIABLE',
    'La variable para el título debe ser visible, de esta dimensión y sin condiciones.',
  ],
  ['UNUSED_DIMENSION', 'Esta dimensión no tiene variables.'],
  ['DUPLICATED_DIMENSION', 'Dimensión repetida.'],
]);

const REPEAT_REASONS: ReadonlyMap<string, string> = new Map([
  ['NOT_AN_INTEGER', 'Solo una variable entera puede repetir la dimensión siguiente.'],
  ['INVALID_MODE', 'La variable de bucle debe ser editable o fija y visible.'],
  ['HAS_CONDITIONS', 'La variable de bucle no puede tener condiciones.'],
  ['RANGE_REQUIRED', `Pon un mínimo y un máximo entre ${MIN_REPEAT_COUNT} y ${MAX_REPEAT_COUNT}.`],
  ['OUT_OF_REPEAT_RANGE', `Debe estar entre ${MIN_REPEAT_COUNT} y ${MAX_REPEAT_COUNT}.`],
  ['NO_NEXT_DIMENSION', `La dimensión ${MAX_DIMENSIONS} no puede repetir otra: es la última.`],
]);

const CONDITION_REASONS: ReadonlyMap<string, string> = new Map([
  ['UNKNOWN_VARIABLE', 'Esa variable ya no existe.'],
  ['LATER_DIMENSION', 'Esa variable está en una dimensión posterior.'],
  ['REFERENCE_NOT_VISIBLE', 'Esa variable no se ve en el formulario.'],
  ['SELF_REFERENCE', 'Una variable no puede depender de sí misma.'],
  ['OPERATOR_NOT_APPLICABLE', 'Ese operador no aplica al tipo de la variable.'],
  ['INVALID_VALUE', 'El valor no es válido para esa variable.'],
]);

/** Mensaje de un problema devuelto por el Backend (`400 INVALID_RECIPE_TEMPLATE`). */
export function templateIssueMessage(issue: RecipeTemplateIssue): string {
  if (issue.reason === 'INVALID_RANGE' && issue.rangeReason) {
    return RANGE_REASONS.get(issue.rangeReason) ?? 'Rango no válido.';
  }
  if (issue.reason === 'INVALID_REPEAT_VARIABLE') {
    return REPEAT_REASONS.get(issue.repeatReason ?? '') ?? 'Revisa la variable de bucle.';
  }
  if (issue.reason === 'INVALID_CONDITION') {
    return CONDITION_REASONS.get(issue.conditionReason ?? '') ?? 'Revisa esta condición.';
  }
  if (issue.reason === 'CONDITION_CYCLE') {
    return issue.cycle
      ? `Esta condición crea un ciclo: ${issue.cycle.join(' → ')}.`
      : 'Las condiciones forman un ciclo.';
  }
  return ISSUE_MESSAGES.get(issue.reason) ?? 'Revisa este ajuste.';
}

/** Reparte los problemas del Backend entre variables, condiciones, dimensiones, filas y elementos. */
export function mapServerIssues(
  issues: readonly RecipeTemplateIssue[],
  rows: DimensionRows,
): TemplateErrors {
  const errors = emptyErrors();
  for (const issue of issues) {
    const message = templateIssueMessage(issue);
    if (issue.row !== undefined) {
      const dimensionRows = rows[issue.dimension ?? 1] ?? [];
      const row = dimensionRows.filter((candidate) => candidate.items.length > 0)[issue.row];
      const item = issue.item !== undefined ? row?.items[issue.item] : undefined;
      if (item) {
        errors.items[item.uid] = message;
      } else if (row) {
        errors.rows[row.uid] = message;
      } else {
        errors.layout.push(message);
      }
    } else if (issue.reason === 'VARIABLE_NOT_PLACED') {
      errors.layout.push(`Falta colocar «${issue.signalVariableName}».`);
    } else if (issue.signalVariableName) {
      const name = issue.signalVariableName;
      if (issue.reason === 'INVALID_CONDITION' && issue.group !== undefined) {
        errors.conditions[name] = {
          ...errors.conditions[name],
          [`${issue.group}.${issue.condition ?? 0}`]: message,
        };
      }
      const field: RecipeConfigField =
        issue.field ?? (issue.reason === 'CONDITION_CYCLE' ? 'conditionGroups' : 'label');
      errors.variables[name] = { ...errors.variables[name], [field]: message };
    } else if (issue.dimension !== undefined) {
      addDimensionError(errors, issue.dimension, message);
    } else {
      errors.layout.push(message);
    }
  }
  return errors;
}

const STALE_FIELD_LABELS: Partial<Record<RecipeConfigField, string>> = {
  min: 'el mínimo',
  max: 'el máximo',
  decimals: 'los decimales',
  minLength: 'la longitud mínima',
  maxLength: 'la longitud máxima',
  options: 'las opciones',
  booleanLabels: 'los textos de Sí/No',
  unit: 'la unidad',
  defaultValue: 'el valor por defecto',
  fixedValue: 'el valor fijo',
  label: 'el nombre visible',
  helpText: 'el texto de ayuda',
  dimension: 'la dimensión',
  repeatsDimension: 'la variable de bucle',
  conditionGroups: 'las condiciones',
  valueWhenHidden: 'el valor cuando está oculta',
};

/** Campos cuyo valor llega a la máquina: si dejan de valer, bloquean la activación (spec 27). */
const BLOCKING_FIELDS: readonly RecipeConfigField[] = [
  'fixedValue',
  'repeatsDimension',
  'valueWhenHidden',
  'dimension',
];

/** Aviso legible de una configuración guardada que ya no vale. */
export function staleConfigMessage(stale: StaleTemplateConfig): string {
  const field = STALE_FIELD_LABELS[stale.field] ?? stale.field;
  if (stale.field === 'fixedValue') {
    return `${stale.signalVariableName}: el valor fijo ya no es válido. Corrígelo para poder activar recetas.`;
  }
  if (stale.field === 'conditionGroups') {
    return `${stale.signalVariableName}: alguna de sus condiciones ya no vale. Se ignoran todas y la variable se ve siempre.`;
  }
  if (BLOCKING_FIELDS.includes(stale.field)) {
    return `${stale.signalVariableName}: ${field} ya no vale. Corrígelo para poder activar recetas.`;
  }
  return `${stale.signalVariableName}: ${field} ya no vale y se ignora.`;
}

/** Texto del diálogo de confirmación cuando guardar deja recetas incompletas. */
export function impactMessage(impact: RecipeTemplateImpact): string {
  const count = impact.recipesBecomingIncomplete;
  const recipes = count === 1 ? '1 receta incompleta' : `${count} recetas incompletas`;
  const active = impact.activeRecipeBecomingIncomplete
    ? ` (entre ellas la activa, «${impact.activeRecipeBecomingIncomplete.title}»)`
    : '';
  const examples =
    impact.examples.length > 0
      ? ` Por ejemplo: ${impact.examples.map((title) => `«${title}»`).join(', ')}.`
      : '';
  return `Este cambio deja ${recipes}${active}. Habrá que revisarlas antes de poder activarlas.${examples}`;
}

const API_ERROR_MESSAGES: ReadonlyMap<string, string> = new Map([
  ['INVALID_RECIPE_TEMPLATE', 'Revisa los ajustes marcados.'],
  ['RECIPE_TEMPLATE_MODIFIED', 'Otra persona ha guardado cambios en la receta base.'],
  ['RECIPE_VARIABLES_NOT_AVAILABLE', 'Esta máquina no tiene variables de receta.'],
  ['MACHINE_NOT_FOUND', 'La máquina no existe.'],
]);

export function templateErrorMessage(error: ApiError): string {
  return API_ERROR_MESSAGES.get(error.code) ?? 'No se ha podido completar la operación.';
}
