import { isNumericDataType } from './connection-config.vo';
import {
  type ConditionGroup,
  conditionIssue,
  type ConditionIssueReason,
  findConditionCycle,
  MAX_CONDITION_GROUPS,
  MAX_CONDITIONS_PER_GROUP,
  referencedVariables,
} from './recipe-conditions.vo';
import {
  type RecipeOption,
  type RecipeValue,
  recipeValueIssue,
  type RecipeValueRuleReason,
  type RecipeValueRules,
  type RecipeVariable,
} from './recipe.vo';
import { isIntegerDataType, numericTypeRange, validateWriteValue } from './write-package.vo';

/**
 * Receta base de una Machine (docs/specs/26-receta-base.md, ampliada por
 * docs/specs/27-dimensiones-subrecetas.md): qué variables de receta aparecen en
 * el formulario, cuáles tienen valor fijo, sus reglas, en qué dimensión van, qué
 * variable repite la dimensión siguiente, sus condiciones de visibilidad y la
 * disposición del formulario de cada dimensión. Todo lo de este fichero son funciones puras.
 */

export const RECIPE_VARIABLE_MODES = [
  'EDITABLE',
  'FIXED_VISIBLE',
  'FIXED_HIDDEN',
  'HIDDEN',
] as const;
export type RecipeVariableMode = (typeof RECIPE_VARIABLE_MODES)[number];

export const MAX_TEMPLATE_LABEL_LENGTH = 60;
export const MAX_TEMPLATE_HELP_TEXT_LENGTH = 300;
export const MAX_TEMPLATE_UNIT_LENGTH = 16;
export const MAX_TEMPLATE_DECIMALS = 6;
export const MAX_TEMPLATE_STRING_LENGTH = 256;
export const MAX_BOOLEAN_LABEL_LENGTH = 30;
export const MIN_TEMPLATE_OPTIONS = 2;
export const MAX_TEMPLATE_OPTIONS = 50;
export const MAX_OPTION_LABEL_LENGTH = 60;
export const MAX_LAYOUT_TITLE_LENGTH = 80;
export const MAX_LAYOUT_TEXT_LENGTH = 300;
export const MAX_LAYOUT_ROWS = 200;
export const LAYOUT_COLUMNS = 12;
/** Anchos permitidos en columnas: 25 %, 33 %, 50 %, 66 %, 75 % y 100 %. */
export const LAYOUT_SPANS: readonly number[] = [3, 4, 6, 8, 9, 12];
/** Dimensiones posibles: la 1 es la receta; de la 2 a la 4, subrecetas (spec 27). */
export const MAX_DIMENSIONS = 4;
/** Rango que debe tener una variable de bucle: de 1 a 50 subrecetas por nivel (spec 27). */
export const MIN_REPEAT_COUNT = 1;
export const MAX_REPEAT_COUNT = 50;
export const MAX_DIMENSION_NAME_LENGTH = 40;
/** Ancho de cada variable en la receta base por defecto: tres por fila. */
const DEFAULT_SPAN = 4;

export type BooleanLabels = { falseLabel: string; trueLabel: string };

/** Configuración de una variable de receta. `null` = sin configurar. */
export type RecipeVariableConfig = {
  signalVariableName: string;
  mode: RecipeVariableMode;
  label: string | null;
  helpText: string | null;
  unit: string | null;
  decimals: number | null;
  min: number | null;
  max: number | null;
  minLength: number | null;
  maxLength: number | null;
  booleanLabels: BooleanLabels | null;
  options: RecipeOption[] | null;
  defaultValue: RecipeValue | null;
  fixedValue: RecipeValue | null;
  /** Dimensión de la variable, de 1 a 4 (spec 27). */
  dimension: number;
  /** `true` si su valor es el número de subrecetas de la dimensión siguiente (spec 27). */
  repeatsDimension: boolean;
  /** Se ve si se cumple al menos un grupo; `null` = siempre (spec 27). */
  conditionGroups: ConditionGroup[] | null;
  /** Valor que llega a la receta activa cuando la variable está oculta por sus condiciones (spec 27). */
  valueWhenHidden: RecipeValue | null;
};

export type RecipeConfigField = Exclude<keyof RecipeVariableConfig, 'signalVariableName' | 'mode'>;

/** Campos que pueden ir sin configurar (`null`) y que solo aplican a ciertos tipos y modos. */
type NullableConfigField = Exclude<RecipeConfigField, 'dimension' | 'repeatsDimension'>;

export type RecipeLayoutItem =
  | { type: 'TITLE' | 'TEXT'; span: number; text: string }
  | { type: 'VARIABLE'; span: number; signalVariableName: string }
  | { type: 'SPACER'; span: number };

export type RecipeLayoutItemType = RecipeLayoutItem['type'];
export const RECIPE_LAYOUT_ITEM_TYPES: readonly RecipeLayoutItemType[] = [
  'TITLE',
  'VARIABLE',
  'TEXT',
  'SPACER',
];

export type RecipeLayout = { rows: { items: RecipeLayoutItem[] }[] };

/** Disposición del formulario de una dimensión (spec 27, "Disposición por dimensión"). */
export type RecipeDimensionLayout = RecipeLayout & { dimension: number };

/** Nombre y variable de título de una dimensión repetida (spec 27, "Dimensiones"). */
export type RecipeDimensionSettings = {
  number: number;
  name: string;
  titleVariable: string | null;
};

export type RecipeTemplateContent = {
  variables: RecipeVariableConfig[];
  dimensions: RecipeDimensionSettings[];
  layouts: RecipeDimensionLayout[];
};

export type RangeIssueReason =
  'MIN_GREATER_THAN_MAX' | 'OUT_OF_TYPE_RANGE' | 'OUT_OF_MAPPING_RANGE';

export type RepeatIssueReason =
  | 'NOT_AN_INTEGER'
  | 'INVALID_MODE'
  | 'HAS_CONDITIONS'
  | 'RANGE_REQUIRED'
  | 'OUT_OF_REPEAT_RANGE'
  | 'NO_NEXT_DIMENSION';

export type ConditionGroupsIssueReason = 'TOO_MANY_GROUPS' | 'EMPTY_GROUP' | 'TOO_MANY_CONDITIONS';

export type ConditionReferenceReason =
  | 'UNKNOWN_VARIABLE'
  | 'LATER_DIMENSION'
  | 'REFERENCE_NOT_VISIBLE'
  | 'SELF_REFERENCE'
  | ConditionIssueReason;

export type TemplateVariableIssueReason =
  | 'MISSING'
  | 'NOT_A_RECIPE_VARIABLE'
  | 'DUPLICATED'
  | 'NOT_APPLICABLE'
  | 'FIXED_VALUE_REQUIRED'
  | 'INVALID_RANGE'
  | 'INVALID_LENGTH'
  | 'INVALID_DECIMALS'
  | 'INVALID_OPTIONS'
  | 'INVALID_DEFAULT_VALUE'
  | 'INVALID_FIXED_VALUE'
  | 'INVALID_DIMENSION'
  | 'DIMENSION_GAP'
  | 'EMPTY_DIMENSION'
  | 'DUPLICATED_REPEAT_VARIABLE'
  | 'INVALID_REPEAT_VARIABLE'
  | 'INVALID_CONDITION'
  | 'INVALID_CONDITION_GROUPS'
  | 'CONDITION_CYCLE'
  | 'CONDITION_REFERENCE_INVALID'
  | 'WHEN_HIDDEN_VALUE_REQUIRED'
  | 'INVALID_WHEN_HIDDEN_VALUE';

export type TemplateVariableIssue = {
  signalVariableName: string;
  field?: RecipeConfigField;
  reason: TemplateVariableIssueReason;
  rangeReason?: RangeIssueReason;
  valueReason?: RecipeValueRuleReason;
  repeatReason?: RepeatIssueReason;
  groupsReason?: ConditionGroupsIssueReason;
  conditionReason?: ConditionReferenceReason;
  /** Índices del grupo y de la condición dentro del grupo (`INVALID_CONDITION`). */
  group?: number;
  condition?: number;
  /** Variables del ciclo, cerrándose en la primera (`CONDITION_CYCLE`). */
  cycle?: string[];
  min?: number;
  max?: number;
};

export type TemplateLayoutIssueReason =
  | 'EMPTY_ROW'
  | 'ROW_TOO_WIDE'
  | 'INVALID_SPAN'
  | 'TOO_MANY_ROWS'
  | 'TEXT_REQUIRED'
  | 'TEXT_TOO_LONG'
  | 'VARIABLE_NOT_PLACED'
  | 'VARIABLE_NOT_VISIBLE'
  | 'VARIABLE_REPEATED'
  | 'WRONG_DIMENSION_LAYOUT';

export type TemplateLayoutIssue = {
  dimension?: number;
  row?: number;
  item?: number;
  signalVariableName?: string;
  reason: TemplateLayoutIssueReason;
};

export type TemplateDimensionIssueReason =
  | 'DIMENSION_NAME_REQUIRED'
  | 'DIMENSION_NAME_TOO_LONG'
  | 'INVALID_TITLE_VARIABLE'
  | 'UNUSED_DIMENSION'
  | 'DUPLICATED_DIMENSION';

export type TemplateDimensionIssue = { dimension: number; reason: TemplateDimensionIssueReason };

export type TemplateIssue = TemplateVariableIssue | TemplateLayoutIssue | TemplateDimensionIssue;

/** Configuración guardada que ya no vale con las variables actuales (specs 26 y 27). */
export type StaleTemplateConfig = {
  signalVariableName: string;
  field: RecipeConfigField;
  reason: TemplateVariableIssueReason;
  rangeReason?: RangeIssueReason;
  valueReason?: RecipeValueRuleReason;
  repeatReason?: RepeatIssueReason;
};

const VISIBLE_MODES: readonly RecipeVariableMode[] = ['EDITABLE', 'FIXED_VISIBLE'];
const FIXED_MODES: readonly RecipeVariableMode[] = ['FIXED_VISIBLE', 'FIXED_HIDDEN'];

type FieldRule = {
  appliesToType: (dataType: string) => boolean;
  modes: readonly RecipeVariableMode[];
};

const ANY_TYPE = () => true;
const isRealType = (dataType: string) => dataType === 'Float' || dataType === 'Double';

/** A qué tipos y modos aplica cada campo (spec 26, tabla "Configuración de una variable"; spec 27). */
const FIELD_RULES: Record<NullableConfigField, FieldRule> = {
  label: { appliesToType: ANY_TYPE, modes: VISIBLE_MODES },
  helpText: { appliesToType: ANY_TYPE, modes: VISIBLE_MODES },
  unit: { appliesToType: isNumericDataType, modes: VISIBLE_MODES },
  decimals: { appliesToType: isRealType, modes: ['EDITABLE'] },
  min: { appliesToType: isNumericDataType, modes: ['EDITABLE'] },
  max: { appliesToType: isNumericDataType, modes: ['EDITABLE'] },
  minLength: { appliesToType: (dataType) => dataType === 'String', modes: ['EDITABLE'] },
  maxLength: { appliesToType: (dataType) => dataType === 'String', modes: ['EDITABLE'] },
  booleanLabels: { appliesToType: (dataType) => dataType === 'Boolean', modes: VISIBLE_MODES },
  options: { appliesToType: isIntegerDataType, modes: VISIBLE_MODES },
  defaultValue: { appliesToType: ANY_TYPE, modes: ['EDITABLE'] },
  fixedValue: { appliesToType: ANY_TYPE, modes: FIXED_MODES },
  conditionGroups: { appliesToType: ANY_TYPE, modes: VISIBLE_MODES },
  valueWhenHidden: { appliesToType: ANY_TYPE, modes: VISIBLE_MODES },
};

const NULLABLE_FIELDS = Object.keys(FIELD_RULES) as NullableConfigField[];

/** `true` si el modo hace que la variable aparezca en el formulario de recetas. */
export function isVisibleMode(mode: RecipeVariableMode): boolean {
  return VISIBLE_MODES.includes(mode);
}

/** `true` si el modo tiene valor fijo (llega a la receta activa desde la receta base). */
export function isFixedMode(mode: RecipeVariableMode): boolean {
  return FIXED_MODES.includes(mode);
}

/** `true` si el campo aplica al tipo y al modo de la variable (dimensión y bucle se validan aparte). */
export function fieldApplies(
  field: RecipeConfigField,
  dataType: string,
  mode: RecipeVariableMode,
): boolean {
  if (field === 'dimension' || field === 'repeatsDimension') {
    return true;
  }
  const rule = FIELD_RULES[field];
  return rule.appliesToType(dataType) && rule.modes.includes(mode);
}

/** Configuración vacía (todo sin configurar, en la dimensión 1) con el modo indicado. */
export function blankVariableConfig(
  signalVariableName: string,
  mode: RecipeVariableMode,
): RecipeVariableConfig {
  return {
    signalVariableName,
    mode,
    label: null,
    helpText: null,
    unit: null,
    decimals: null,
    min: null,
    max: null,
    minLength: null,
    maxLength: null,
    booleanLabels: null,
    options: null,
    defaultValue: null,
    fixedValue: null,
    dimension: 1,
    repeatsDimension: false,
    conditionGroups: null,
    valueWhenHidden: null,
  };
}

/** Receta base tal como puede estar guardada antes de la spec 27: sin dimensiones y con `layout`. */
export type StoredRecipeTemplateContent = {
  variables: (Omit<
    RecipeVariableConfig,
    'dimension' | 'repeatsDimension' | 'conditionGroups' | 'valueWhenHidden'
  > &
    Partial<RecipeVariableConfig>)[];
  dimensions?: RecipeDimensionSettings[] | null;
  layouts?: RecipeDimensionLayout[] | null;
  layout?: RecipeLayout | null;
};

/**
 * Completa una receta base guardada antes de la spec 27 (spec 27, "Compatibilidad"):
 * todas las variables en la dimensión 1, sin bucles ni condiciones, y su `layout`
 * como la disposición de la dimensión 1.
 */
export function normalizeTemplateContent(
  stored: StoredRecipeTemplateContent,
): RecipeTemplateContent {
  return {
    variables: stored.variables.map((config) => ({
      ...config,
      dimension: config.dimension ?? 1,
      repeatsDimension: config.repeatsDimension ?? false,
      conditionGroups: config.conditionGroups ?? null,
      valueWhenHidden: config.valueWhenHidden ?? null,
    })),
    dimensions: stored.dimensions ?? [],
    layouts: stored.layouts ?? (stored.layout ? [{ dimension: 1, rows: stored.layout.rows }] : []),
  };
}

/**
 * Receta base por defecto (spec 26, "Receta base por defecto"): todas las
 * variables editables en la dimensión 1, sin más configuración, en filas de tres
 * al 33 % en el orden de la GVL. Reproduce el comportamiento de la spec 25.
 */
export function defaultTemplateContent(
  variables: readonly RecipeVariable[],
): RecipeTemplateContent {
  return {
    variables: variables.map((variable) =>
      blankVariableConfig(variable.signalVariableName, 'EDITABLE'),
    ),
    dimensions: [],
    layouts: [
      {
        dimension: 1,
        rows: chunkVariablesIntoRows(variables.map((variable) => variable.signalVariableName)),
      },
    ],
  };
}

function chunkVariablesIntoRows(names: readonly string[]): RecipeLayout['rows'] {
  const perRow = LAYOUT_COLUMNS / DEFAULT_SPAN;
  const rows: RecipeLayout['rows'] = [];
  for (let index = 0; index < names.length; index += perRow) {
    rows.push({
      items: names.slice(index, index + perRow).map((signalVariableName) => ({
        type: 'VARIABLE' as const,
        span: DEFAULT_SPAN,
        signalVariableName,
      })),
    });
  }
  return rows;
}

/**
 * Reglas efectivas de una variable con su configuración (spec 26, "Reglas
 * efectivas"): `min`/`max` de la receta base si aplican, si no los del mapeo;
 * decimales, longitud y opciones solo si aplican a su tipo y modo.
 */
export function effectiveRules(
  variable: RecipeVariable,
  config: RecipeVariableConfig,
): RecipeValueRules {
  const applies = (field: NullableConfigField) =>
    config[field] !== null && fieldApplies(field, variable.dataType, config.mode);
  return {
    ...variable,
    min: applies('min') ? config.min : variable.min,
    max: applies('max') ? config.max : variable.max,
    decimals: applies('decimals') ? config.decimals : null,
    minLength: applies('minLength') ? config.minLength : null,
    maxLength: applies('maxLength') ? config.maxLength : null,
    options: applies('options') ? config.options : null,
  };
}

type Inspection = { issues: TemplateVariableIssue[]; sanitized: RecipeVariableConfig };

type IssueDetail = Omit<TemplateVariableIssue, 'signalVariableName' | 'field'>;

/**
 * Revisa la configuración de una variable contra su tipo, su mapeo y su modo,
 * sin mirar las demás variables (las referencias de sus condiciones y la
 * estructura de dimensiones se revisan aparte). Devuelve todos los problemas y una
 * versión saneada sin los campos que fallan, salvo `fixedValue` y
 * `valueWhenHidden`, que se conservan porque ignorarlos cambiaría lo que llega a
 * la máquina, y `repeatsDimension`, que lo decide quien llama. La validación al
 * guardar usa `issues`; la lectura de una receta base guardada usa `sanitized` y
 * los convierte en `staleConfig`.
 */
export function inspectVariableConfig(
  config: RecipeVariableConfig,
  variable: RecipeVariable,
): Inspection {
  const name = variable.signalVariableName;
  const issues: TemplateVariableIssue[] = [];
  const sanitized: RecipeVariableConfig = { ...config };
  const report = (field: RecipeConfigField, issue: IssueDetail) =>
    issues.push({ signalVariableName: name, field, ...issue });
  const drop = (field: NullableConfigField, issue: IssueDetail) => {
    report(field, issue);
    (sanitized as Record<NullableConfigField, unknown>)[field] = null;
  };

  for (const field of NULLABLE_FIELDS) {
    if (sanitized[field] !== null && !fieldApplies(field, variable.dataType, config.mode)) {
      drop(field, { reason: 'NOT_APPLICABLE' });
    }
  }
  if (!isValidDimension(config.dimension)) {
    report('dimension', { reason: 'INVALID_DIMENSION' });
  }

  inspectRange(sanitized, variable, drop);
  inspectLengthAndDecimals(sanitized, drop);
  if (sanitized.options !== null) {
    const rules = effectiveRules(variable, { ...sanitized, options: null });
    if (!optionsAreValid(sanitized.options, rules)) {
      drop('options', { reason: 'INVALID_OPTIONS' });
    }
  }
  const groupsReason = conditionGroupsIssue(sanitized.conditionGroups);
  if (groupsReason) {
    drop('conditionGroups', { reason: 'INVALID_CONDITION_GROUPS', groupsReason });
  }

  const rules = effectiveRules(variable, sanitized);
  if (sanitized.defaultValue !== null) {
    const issue = recipeValueIssue(rules, sanitized.defaultValue);
    if (issue) {
      drop('defaultValue', { reason: 'INVALID_DEFAULT_VALUE', valueReason: issue.reason });
    }
  }
  if (isFixedMode(config.mode)) {
    if (sanitized.fixedValue === null) {
      report('fixedValue', { reason: 'FIXED_VALUE_REQUIRED' });
    } else {
      const issue = recipeValueIssue(rules, sanitized.fixedValue);
      if (issue) {
        report('fixedValue', { reason: 'INVALID_FIXED_VALUE', valueReason: issue.reason });
      }
    }
  }
  inspectValueWhenHidden(sanitized, rules, report, drop);
  const repeatReason = config.repeatsDimension ? repeatIssue(sanitized, rules) : null;
  if (repeatReason) {
    report('repeatsDimension', { reason: 'INVALID_REPEAT_VARIABLE', repeatReason });
  }
  return { issues, sanitized };
}

function isValidDimension(dimension: number): boolean {
  return Number.isInteger(dimension) && dimension >= 1 && dimension <= MAX_DIMENSIONS;
}

function conditionGroupsIssue(
  groups: readonly ConditionGroup[] | null,
): ConditionGroupsIssueReason | null {
  if (groups === null) {
    return null;
  }
  if (groups.length > MAX_CONDITION_GROUPS) {
    return 'TOO_MANY_GROUPS';
  }
  if (groups.some((group) => group.conditions.length === 0)) {
    return 'EMPTY_GROUP';
  }
  if (groups.some((group) => group.conditions.length > MAX_CONDITIONS_PER_GROUP)) {
    return 'TOO_MANY_CONDITIONS';
  }
  return null;
}

/** `valueWhenHidden` es obligatorio con condiciones, no aplica sin ellas y cumple las reglas efectivas. */
function inspectValueWhenHidden(
  config: RecipeVariableConfig,
  rules: RecipeValueRules,
  report: (field: RecipeConfigField, issue: IssueDetail) => void,
  drop: (field: NullableConfigField, issue: IssueDetail) => void,
): void {
  if (config.conditionGroups === null) {
    if (config.valueWhenHidden !== null) {
      drop('valueWhenHidden', { reason: 'NOT_APPLICABLE' });
    }
    return;
  }
  if (config.valueWhenHidden === null) {
    report('valueWhenHidden', { reason: 'WHEN_HIDDEN_VALUE_REQUIRED' });
    return;
  }
  const issue = recipeValueIssue(rules, config.valueWhenHidden);
  if (issue) {
    report('valueWhenHidden', { reason: 'INVALID_WHEN_HIDDEN_VALUE', valueReason: issue.reason });
  }
}

/**
 * Motivo por el que una variable no puede ser la variable de bucle (spec 27,
 * "Variable de bucle"), o `null` si puede: entera, editable o fija visible, sin
 * condiciones, en una dimensión con siguiente y con un rango efectivo entre 1 y 50.
 */
function repeatIssue(
  config: RecipeVariableConfig,
  rules: RecipeValueRules,
): RepeatIssueReason | null {
  if (!isIntegerDataType(rules.dataType)) {
    return 'NOT_AN_INTEGER';
  }
  if (!isVisibleMode(config.mode)) {
    return 'INVALID_MODE';
  }
  if (config.conditionGroups !== null) {
    return 'HAS_CONDITIONS';
  }
  if (config.dimension >= MAX_DIMENSIONS) {
    return 'NO_NEXT_DIMENSION';
  }
  if (config.mode === 'FIXED_VISIBLE') {
    const value = config.fixedValue;
    const inRange =
      typeof value === 'number' &&
      Number.isInteger(value) &&
      value >= MIN_REPEAT_COUNT &&
      value <= MAX_REPEAT_COUNT;
    return value === null || inRange ? null : 'OUT_OF_REPEAT_RANGE';
  }
  if (rules.min === null || rules.max === null) {
    return 'RANGE_REQUIRED';
  }
  return rules.min < MIN_REPEAT_COUNT || rules.max > MAX_REPEAT_COUNT
    ? 'OUT_OF_REPEAT_RANGE'
    : null;
}

type Drop = (field: NullableConfigField, issue: IssueDetail) => void;

function inspectRange(config: RecipeVariableConfig, variable: RecipeVariable, drop: Drop): void {
  for (const field of ['min', 'max'] as const) {
    const value = config[field];
    if (value === null) {
      continue;
    }
    const typeRange = numericTypeRange(variable.dataType);
    if (!validateWriteValue({ dataType: variable.dataType }, value).ok) {
      drop(field, {
        reason: 'INVALID_RANGE',
        rangeReason: 'OUT_OF_TYPE_RANGE',
        ...(typeRange ? { min: typeRange[0], max: typeRange[1] } : {}),
      });
      continue;
    }
    const belowMapping = variable.min !== null && value < variable.min;
    const aboveMapping = variable.max !== null && value > variable.max;
    if (belowMapping || aboveMapping) {
      drop(field, {
        reason: 'INVALID_RANGE',
        rangeReason: 'OUT_OF_MAPPING_RANGE',
        ...(variable.min !== null ? { min: variable.min } : {}),
        ...(variable.max !== null ? { max: variable.max } : {}),
      });
    }
  }
  if (config.min !== null && config.max !== null && config.min > config.max) {
    drop('max', { reason: 'INVALID_RANGE', rangeReason: 'MIN_GREATER_THAN_MAX' });
  }
}

function inspectLengthAndDecimals(config: RecipeVariableConfig, drop: Drop): void {
  const isLength = (value: number | null) =>
    value === null ||
    (Number.isInteger(value) && value >= 0 && value <= MAX_TEMPLATE_STRING_LENGTH);
  if (!isLength(config.minLength)) {
    drop('minLength', { reason: 'INVALID_LENGTH' });
  }
  if (!isLength(config.maxLength)) {
    drop('maxLength', { reason: 'INVALID_LENGTH' });
  }
  if (
    config.minLength !== null &&
    config.maxLength !== null &&
    config.minLength > config.maxLength
  ) {
    drop('maxLength', { reason: 'INVALID_LENGTH' });
  }
  const decimals = config.decimals;
  if (
    decimals !== null &&
    !(Number.isInteger(decimals) && decimals >= 0 && decimals <= MAX_TEMPLATE_DECIMALS)
  ) {
    drop('decimals', { reason: 'INVALID_DECIMALS' });
  }
}

function optionsAreValid(options: readonly RecipeOption[], rules: RecipeValueRules): boolean {
  if (options.length < MIN_TEMPLATE_OPTIONS || options.length > MAX_TEMPLATE_OPTIONS) {
    return false;
  }
  const values = new Set(options.map((option) => option.value));
  return (
    values.size === options.length &&
    options.every(
      (option) => option.label.trim().length > 0 && recipeValueIssue(rules, option.value) === null,
    )
  );
}

/** Una variable de receta con su configuración y sus reglas efectivas. */
type ConfiguredVariable = {
  variable: RecipeVariable;
  config: RecipeVariableConfig;
  rules: RecipeValueRules;
};

/**
 * Problemas de las condiciones de una variable frente a las demás (spec 27,
 * "Condiciones"): la variable referida existe, no es ella misma, está en su
 * dimensión o en una anterior, es visible, y el operador y el valor le aplican.
 */
export function inspectConditionReferences(
  config: RecipeVariableConfig,
  byName: ReadonlyMap<string, ConfiguredVariable>,
): TemplateVariableIssue[] {
  const issues: TemplateVariableIssue[] = [];
  (config.conditionGroups ?? []).forEach((group, groupIndex) =>
    group.conditions.forEach((condition, conditionIndex) => {
      const reason = conditionReferenceReason(config, condition, byName);
      if (reason) {
        issues.push({
          signalVariableName: config.signalVariableName,
          field: 'conditionGroups',
          reason: 'INVALID_CONDITION',
          conditionReason: reason,
          group: groupIndex,
          condition: conditionIndex,
        });
      }
    }),
  );
  return issues;
}

function conditionReferenceReason(
  config: RecipeVariableConfig,
  condition: ConditionGroup['conditions'][number],
  byName: ReadonlyMap<string, ConfiguredVariable>,
): ConditionReferenceReason | null {
  if (condition.signalVariableName === config.signalVariableName) {
    return 'SELF_REFERENCE';
  }
  const referenced = byName.get(condition.signalVariableName);
  if (!referenced) {
    return 'UNKNOWN_VARIABLE';
  }
  if (!isVisibleMode(referenced.config.mode)) {
    return 'REFERENCE_NOT_VISIBLE';
  }
  if (referenced.config.dimension > config.dimension) {
    return 'LATER_DIMENSION';
  }
  return conditionIssue(condition, referenced.rules);
}

/**
 * Dependencias entre variables por sus condiciones, para buscar ciclos. Una
 * condición sobre sí misma ya se informa como `SELF_REFERENCE`, no como ciclo.
 */
function conditionDependencies(configs: readonly RecipeVariableConfig[]): Map<string, string[]> {
  return new Map(
    configs
      .filter((config) => config.conditionGroups !== null)
      .map((config) => [
        config.signalVariableName,
        referencedVariables(config.conditionGroups).filter(
          (name) => name !== config.signalVariableName,
        ),
      ]),
  );
}

/**
 * Problemas de la estructura de dimensiones (spec 27, "Dimensiones"): como mucho
 * una variable de bucle por dimensión, dimensiones consecutivas (cada una con
 * variables necesita un bucle en la anterior), una variable visible tras cada
 * bucle, y nombre y variable de título válidos para cada dimensión repetida.
 * `repeatNames` son las variables de bucle que se tienen en cuenta.
 */
export function inspectDimensions(
  configs: readonly RecipeVariableConfig[],
  settings: readonly RecipeDimensionSettings[],
  repeatNames: ReadonlySet<string>,
): (TemplateVariableIssue | TemplateDimensionIssue)[] {
  const issues: (TemplateVariableIssue | TemplateDimensionIssue)[] = [];
  const reachingPlc = configs.filter(
    (config) => config.mode !== 'HIDDEN' && isValidDimension(config.dimension),
  );
  const usedDimensions = new Set([1, ...reachingPlc.map((config) => config.dimension)]);
  const repeatByDimension = new Map<number, string>();
  for (const config of reachingPlc) {
    if (!repeatNames.has(config.signalVariableName)) {
      continue;
    }
    if (repeatByDimension.has(config.dimension)) {
      issues.push({
        signalVariableName: config.signalVariableName,
        field: 'repeatsDimension',
        reason: 'DUPLICATED_REPEAT_VARIABLE',
      });
      continue;
    }
    repeatByDimension.set(config.dimension, config.signalVariableName);
    const nextHasVisible = configs.some(
      (other) => other.dimension === config.dimension + 1 && isVisibleMode(other.mode),
    );
    if (!nextHasVisible) {
      issues.push({
        signalVariableName: config.signalVariableName,
        field: 'repeatsDimension',
        reason: 'EMPTY_DIMENSION',
      });
    }
  }
  for (const config of reachingPlc) {
    if (config.dimension > 1 && !repeatByDimension.has(config.dimension - 1)) {
      issues.push({
        signalVariableName: config.signalVariableName,
        field: 'dimension',
        reason: 'DIMENSION_GAP',
      });
    }
  }
  issues.push(...inspectDimensionSettings(configs, settings, usedDimensions));
  return issues;
}

function inspectDimensionSettings(
  configs: readonly RecipeVariableConfig[],
  settings: readonly RecipeDimensionSettings[],
  usedDimensions: ReadonlySet<number>,
): TemplateDimensionIssue[] {
  const issues: TemplateDimensionIssue[] = [];
  const seen = new Set<number>();
  for (const entry of settings) {
    const dimension = entry.number;
    if (seen.has(dimension)) {
      issues.push({ dimension, reason: 'DUPLICATED_DIMENSION' });
      continue;
    }
    seen.add(dimension);
    if (dimension < 2 || !isValidDimension(dimension) || !usedDimensions.has(dimension)) {
      issues.push({ dimension, reason: 'UNUSED_DIMENSION' });
      continue;
    }
    const name = entry.name.trim();
    if (!name) {
      issues.push({ dimension, reason: 'DIMENSION_NAME_REQUIRED' });
    } else if (name.length > MAX_DIMENSION_NAME_LENGTH) {
      issues.push({ dimension, reason: 'DIMENSION_NAME_TOO_LONG' });
    }
    if (
      entry.titleVariable !== null &&
      !isValidTitleVariable(entry.titleVariable, dimension, configs)
    ) {
      issues.push({ dimension, reason: 'INVALID_TITLE_VARIABLE' });
    }
  }
  for (const dimension of usedDimensions) {
    if (dimension > 1 && !seen.has(dimension)) {
      issues.push({ dimension, reason: 'DIMENSION_NAME_REQUIRED' });
    }
  }
  return issues;
}

function isValidTitleVariable(
  name: string,
  dimension: number,
  configs: readonly RecipeVariableConfig[],
): boolean {
  const config = configs.find((candidate) => candidate.signalVariableName === name);
  return (
    !!config &&
    config.dimension === dimension &&
    isVisibleMode(config.mode) &&
    config.conditionGroups === null
  );
}

/**
 * Valida una receta base completa antes de guardarla (spec 26, criterio backend
 * 2; spec 27, criterio backend 1): una configuración por cada variable de receta
 * actual, sin variables de más ni repetidas, condiciones válidas y sin ciclos,
 * una estructura de dimensiones correcta y una disposición válida por dimensión.
 * Devuelve todos los problemas.
 */
export function validateTemplateContent(
  content: RecipeTemplateContent,
  variables: readonly RecipeVariable[],
): TemplateIssue[] {
  const issues: TemplateIssue[] = [];
  const variablesByName = new Map(
    variables.map((variable) => [variable.signalVariableName, variable]),
  );
  const configured = new Map<string, ConfiguredVariable>();
  const repeatNames = new Set<string>();
  for (const config of content.variables) {
    const variable = variablesByName.get(config.signalVariableName);
    if (configured.has(config.signalVariableName)) {
      issues.push({ signalVariableName: config.signalVariableName, reason: 'DUPLICATED' });
      continue;
    }
    if (!variable) {
      issues.push({
        signalVariableName: config.signalVariableName,
        reason: 'NOT_A_RECIPE_VARIABLE',
      });
      continue;
    }
    const inspection = inspectVariableConfig(config, variable);
    issues.push(...inspection.issues);
    configured.set(config.signalVariableName, {
      variable,
      config: inspection.sanitized,
      rules: effectiveRules(variable, inspection.sanitized),
    });
    if (config.repeatsDimension) {
      repeatNames.add(config.signalVariableName);
    }
  }
  for (const variable of variables) {
    if (!configured.has(variable.signalVariableName)) {
      issues.push({ signalVariableName: variable.signalVariableName, reason: 'MISSING' });
    }
  }
  const configs = [...configured.values()].map((entry) => entry.config);
  for (const config of configs) {
    issues.push(...inspectConditionReferences(config, configured));
  }
  const cycle = findConditionCycle(conditionDependencies(configs));
  if (cycle) {
    issues.push({
      signalVariableName: cycle[0],
      field: 'conditionGroups',
      reason: 'CONDITION_CYCLE',
      cycle,
    });
  }
  issues.push(...inspectDimensions(configs, content.dimensions, repeatNames));
  issues.push(...validateLayouts(content.layouts, configs));
  return issues;
}

/** Variables visibles (`EDITABLE` y `FIXED_VISIBLE`) de cada dimensión, en el orden recibido. */
function visibleByDimension(configs: readonly RecipeVariableConfig[]): Map<number, string[]> {
  const result = new Map<number, string[]>([[1, []]]);
  for (const config of configs) {
    if (isVisibleMode(config.mode) && isValidDimension(config.dimension)) {
      result.set(config.dimension, [
        ...(result.get(config.dimension) ?? []),
        config.signalVariableName,
      ]);
    }
  }
  return result;
}

/**
 * Valida las disposiciones de todas las dimensiones (spec 27, "Disposición por
 * dimensión"): una por dimensión, vacía si la dimensión no tiene variables
 * visibles, y cada variable visible en la de su dimensión.
 */
export function validateLayouts(
  layouts: readonly RecipeDimensionLayout[],
  configs: readonly RecipeVariableConfig[],
): (TemplateLayoutIssue | TemplateDimensionIssue)[] {
  const issues: (TemplateLayoutIssue | TemplateDimensionIssue)[] = [];
  const visible = visibleByDimension(configs);
  const seen = new Set<number>();
  for (const layout of layouts) {
    if (seen.has(layout.dimension)) {
      issues.push({ dimension: layout.dimension, reason: 'DUPLICATED_DIMENSION' });
      continue;
    }
    seen.add(layout.dimension);
    const names = visible.get(layout.dimension);
    if (!names) {
      if (layout.rows.length > 0) {
        issues.push({ dimension: layout.dimension, reason: 'UNUSED_DIMENSION' });
      }
      continue;
    }
    issues.push(...validateDimensionLayout(layout, names, visible));
  }
  for (const [dimension, names] of visible) {
    if (!seen.has(dimension)) {
      issues.push(...validateDimensionLayout({ dimension, rows: [] }, names, visible));
    }
  }
  return issues;
}

function validateDimensionLayout(
  layout: RecipeDimensionLayout,
  names: readonly string[],
  visible: ReadonlyMap<number, string[]>,
): TemplateLayoutIssue[] {
  const elsewhere = new Set(
    [...visible.entries()]
      .filter(([dimension]) => dimension !== layout.dimension)
      .flatMap(([, others]) => others),
  );
  return validateLayout(layout, names).map((issue) => ({
    dimension: layout.dimension,
    ...issue,
    ...(issue.reason === 'VARIABLE_NOT_VISIBLE' && elsewhere.has(issue.signalVariableName ?? '')
      ? { reason: 'WRONG_DIMENSION_LAYOUT' as const }
      : {}),
  }));
}

/**
 * Valida una disposición (spec 26, "Disposición"): filas no vacías de como mucho
 * 12 columnas con anchos permitidos, textos obligatorios en títulos y textos, y
 * cada variable visible colocada exactamente una vez (y ninguna otra).
 */
export function validateLayout(
  layout: RecipeLayout,
  visibleNames: readonly string[],
): TemplateLayoutIssue[] {
  const issues: TemplateLayoutIssue[] = [];
  if (layout.rows.length > MAX_LAYOUT_ROWS) {
    issues.push({ reason: 'TOO_MANY_ROWS' });
  }
  const visible = new Set(visibleNames);
  const placed = new Set<string>();
  layout.rows.forEach((row, rowIndex) => {
    if (row.items.length === 0) {
      issues.push({ row: rowIndex, reason: 'EMPTY_ROW' });
      return;
    }
    let width = 0;
    row.items.forEach((item, itemIndex) => {
      const at = { row: rowIndex, item: itemIndex };
      if (!LAYOUT_SPANS.includes(item.span)) {
        issues.push({ ...at, reason: 'INVALID_SPAN' });
      }
      width += item.span;
      if (item.type === 'TITLE' || item.type === 'TEXT') {
        const limit = item.type === 'TITLE' ? MAX_LAYOUT_TITLE_LENGTH : MAX_LAYOUT_TEXT_LENGTH;
        if (!item.text?.trim()) {
          issues.push({ ...at, reason: 'TEXT_REQUIRED' });
        } else if (item.text.trim().length > limit) {
          issues.push({ ...at, reason: 'TEXT_TOO_LONG' });
        }
      }
      if (item.type === 'VARIABLE') {
        const name = item.signalVariableName;
        if (!visible.has(name)) {
          issues.push({ ...at, signalVariableName: name, reason: 'VARIABLE_NOT_VISIBLE' });
        } else if (placed.has(name)) {
          issues.push({ ...at, signalVariableName: name, reason: 'VARIABLE_REPEATED' });
        }
        placed.add(name);
      }
    });
    if (width > LAYOUT_COLUMNS) {
      issues.push({ row: rowIndex, reason: 'ROW_TOO_WIDE' });
    }
  });
  for (const name of visibleNames) {
    if (!placed.has(name)) {
      issues.push({ signalVariableName: name, reason: 'VARIABLE_NOT_PLACED' });
    }
  }
  return issues;
}

/** Una variable de receta con la configuración en vigor y sus reglas efectivas. */
export type ResolvedTemplateVariable = ConfiguredVariable;

/** Una dimensión de las recetas (spec 27): la 1 es la receta; las demás, subrecetas. */
export type ResolvedDimension = {
  number: number;
  /** Nombre de la subreceta («Bobinado»); `null` en la dimensión 1. */
  name: string | null;
  titleVariable: string | null;
  /** Variable válida cuyo valor es el número de subrecetas de la dimensión siguiente. */
  repeatVariable: string | null;
  layout: RecipeLayout;
};

/** Receta base aplicada a las variables actuales: lo que de verdad está en vigor. */
export type ResolvedRecipeTemplate = {
  isDefault: boolean;
  /** Configuración en vigor por variable, en el orden de la GVL (sin la que ya no vale). */
  configs: RecipeVariableConfig[];
  /** Variables nuevas, sin configurar: cuentan como `HIDDEN`. */
  unconfiguredVariables: string[];
  /** Variables configuradas que ya no son de receta. */
  removedVariables: string[];
  staleConfig: StaleTemplateConfig[];
  /**
   * `false` si algún valor fijo o `valueWhenHidden` falta o ya no vale, o si la
   * estructura de dimensiones ya no vale: bloquea la activación.
   */
  isValid: boolean;
  /** Variables con su configuración en vigor y sus reglas efectivas, en el orden de la GVL. */
  variables: ResolvedTemplateVariable[];
  /** Dimensiones en uso, de la 1 en adelante, encadenadas por sus variables de bucle válidas. */
  dimensions: ResolvedDimension[];
  /** Nombre y variable de título guardados de cada dimensión repetida. */
  dimensionSettings: RecipeDimensionSettings[];
  /** Disposición de cada dimensión con variables visibles, sin elementos que ya no lo son. */
  layouts: RecipeDimensionLayout[];
};

/**
 * Aplica una receta base guardada (o la por defecto si no hay) a las variables
 * de receta actuales (spec 26, "Variables nuevas", "Variables que desaparecen" y
 * "Configuración que deja de valer"; spec 27, "Configuración que deja de valer").
 */
export function resolveRecipeTemplate(
  stored: StoredRecipeTemplateContent | null,
  variables: readonly RecipeVariable[],
): ResolvedRecipeTemplate {
  const content = stored ? normalizeTemplateContent(stored) : defaultTemplateContent(variables);
  const storedByName = new Map(
    content.variables.map((config) => [config.signalVariableName, config]),
  );
  const currentNames = new Set(variables.map((variable) => variable.signalVariableName));
  const unconfiguredVariables: string[] = [];
  const staleConfig: StaleTemplateConfig[] = [];
  const resolved = new Map<string, ConfiguredVariable>();
  const repeatNames = new Set<string>();
  let isValid = true;

  for (const variable of variables) {
    const storedConfig = storedByName.get(variable.signalVariableName);
    if (!storedConfig) {
      unconfiguredVariables.push(variable.signalVariableName);
      const config = blankVariableConfig(variable.signalVariableName, 'HIDDEN');
      resolved.set(variable.signalVariableName, {
        variable,
        config,
        rules: effectiveRules(variable, config),
      });
      continue;
    }
    const { issues, sanitized } = inspectVariableConfig(storedConfig, variable);
    for (const issue of issues) {
      if (issue.field) {
        staleConfig.push(toStaleConfig(issue, issue.field));
      }
      if (blocksActivation(issue)) {
        isValid = false;
      }
    }
    if (sanitized.repeatsDimension && !issues.some((issue) => issue.field === 'repeatsDimension')) {
      repeatNames.add(variable.signalVariableName);
    }
    const config = { ...sanitized, repeatsDimension: repeatNames.has(variable.signalVariableName) };
    resolved.set(variable.signalVariableName, {
      variable,
      config,
      rules: effectiveRules(variable, config),
    });
  }

  dropInvalidConditions(resolved, staleConfig);
  for (const issue of inspectDimensions(
    [...resolved.values()].map((entry) => entry.config),
    [],
    repeatNames,
  )) {
    if ('signalVariableName' in issue && issue.field) {
      staleConfig.push(toStaleConfig(issue, issue.field));
      isValid = false;
      if (issue.field === 'repeatsDimension') {
        repeatNames.delete(issue.signalVariableName);
      }
    }
  }

  const entries = [...resolved.values()].map((entry) =>
    entry.config.repeatsDimension && !repeatNames.has(entry.config.signalVariableName)
      ? { ...entry, config: { ...entry.config, repeatsDimension: false } }
      : entry,
  );
  const configs = entries.map((entry) => entry.config);
  const layouts = resolveLayouts(content.layouts, configs);
  const dimensionSettings = resolveDimensionSettings(content.dimensions, configs);
  return {
    isDefault: stored === null,
    configs,
    unconfiguredVariables,
    removedVariables: content.variables
      .map((config) => config.signalVariableName)
      .filter((name) => !currentNames.has(name)),
    staleConfig,
    isValid,
    variables: entries,
    dimensions: chainDimensions(configs, dimensionSettings, layouts),
    dimensionSettings,
    layouts,
  };
}

function toStaleConfig(
  issue: TemplateVariableIssue,
  field: RecipeConfigField,
): StaleTemplateConfig {
  return {
    signalVariableName: issue.signalVariableName,
    field,
    reason: issue.reason,
    ...(issue.rangeReason ? { rangeReason: issue.rangeReason } : {}),
    ...(issue.valueReason ? { valueReason: issue.valueReason } : {}),
    ...(issue.repeatReason ? { repeatReason: issue.repeatReason } : {}),
  };
}

/** Problemas de una receta base guardada que cambian lo que llegaría a la máquina. */
function blocksActivation(issue: TemplateVariableIssue): boolean {
  return (
    issue.field === 'fixedValue' ||
    issue.field === 'repeatsDimension' ||
    issue.reason === 'WHEN_HIDDEN_VALUE_REQUIRED' ||
    issue.reason === 'INVALID_WHEN_HIDDEN_VALUE'
  );
}

/**
 * Si alguna condición de una variable deja de valer (o forma un ciclo), se
 * ignoran todos sus grupos y la variable pasa a verse siempre (spec 27,
 * "Configuración que deja de valer").
 */
function dropInvalidConditions(
  resolved: Map<string, ConfiguredVariable>,
  staleConfig: StaleTemplateConfig[],
): void {
  const drop = (name: string) => {
    const entry = resolved.get(name);
    if (!entry || entry.config.conditionGroups === null) {
      return;
    }
    resolved.set(name, {
      ...entry,
      config: { ...entry.config, conditionGroups: null, valueWhenHidden: null },
    });
    staleConfig.push({
      signalVariableName: name,
      field: 'conditionGroups',
      reason: 'CONDITION_REFERENCE_INVALID',
    });
  };
  for (const entry of [...resolved.values()]) {
    if (inspectConditionReferences(entry.config, resolved).length > 0) {
      drop(entry.config.signalVariableName);
    }
  }
  let cycle = findConditionCycle(
    conditionDependencies([...resolved.values()].map((entry) => entry.config)),
  );
  while (cycle) {
    cycle.forEach(drop);
    cycle = findConditionCycle(
      conditionDependencies([...resolved.values()].map((entry) => entry.config)),
    );
  }
}

/** Disposición de cada dimensión con variables visibles, limpia (ver `cleanLayout`). */
function resolveLayouts(
  layouts: readonly RecipeDimensionLayout[],
  configs: readonly RecipeVariableConfig[],
): RecipeDimensionLayout[] {
  return [...visibleByDimension(configs).entries()]
    .sort(([a], [b]) => a - b)
    .map(([dimension, names]) => ({
      dimension,
      rows: cleanLayout(
        layouts.find((layout) => layout.dimension === dimension) ?? { rows: [] },
        names,
      ).rows,
    }));
}

/** Nombres guardados de las dimensiones; una variable de título que ya no vale se ignora. */
function resolveDimensionSettings(
  settings: readonly RecipeDimensionSettings[],
  configs: readonly RecipeVariableConfig[],
): RecipeDimensionSettings[] {
  return settings.map((entry) => ({
    ...entry,
    titleVariable:
      entry.titleVariable !== null &&
      isValidTitleVariable(entry.titleVariable, entry.number, configs)
        ? entry.titleVariable
        : null,
  }));
}

/** Dimensiones encadenadas desde la 1 por sus variables de bucle (spec 27, "Dimensiones"). */
function chainDimensions(
  configs: readonly RecipeVariableConfig[],
  settings: readonly RecipeDimensionSettings[],
  layouts: readonly RecipeDimensionLayout[],
): ResolvedDimension[] {
  const dimensions: ResolvedDimension[] = [];
  for (let number = 1; number <= MAX_DIMENSIONS; number++) {
    const repeat = configs.find((config) => config.dimension === number && config.repeatsDimension);
    const entry = settings.find((candidate) => candidate.number === number);
    dimensions.push({
      number,
      name: number === 1 ? null : (entry?.name ?? `Dimensión ${number}`),
      titleVariable: number === 1 ? null : (entry?.titleVariable ?? null),
      repeatVariable: repeat?.signalVariableName ?? null,
      layout: { rows: layouts.find((layout) => layout.dimension === number)?.rows ?? [] },
    });
    if (!repeat) {
      break;
    }
  }
  return dimensions;
}

/**
 * Quita de la disposición los elementos de variables que ya no son visibles y
 * las filas que se quedan vacías, y añade al final las visibles que falten (no
 * debería ocurrir con una receta base guardada, pero así ninguna se pierde).
 */
function cleanLayout(layout: RecipeLayout, visibleNames: readonly string[]): RecipeLayout {
  const visible = new Set(visibleNames);
  const placed = new Set<string>();
  const rows = layout.rows
    .map((row) => ({
      items: row.items.filter((item) => {
        if (item.type !== 'VARIABLE') {
          return true;
        }
        if (!visible.has(item.signalVariableName) || placed.has(item.signalVariableName)) {
          return false;
        }
        placed.add(item.signalVariableName);
        return true;
      }),
    }))
    .filter((row) => row.items.some((item) => item.type !== 'SPACER'));
  const unplaced = visibleNames.filter((name) => !placed.has(name));
  return { rows: [...rows, ...chunkVariablesIntoRows(unplaced)] };
}

/**
 * Variables a las que puede referirse una condición de esta variable (spec 27,
 * `conditionCandidates`): las visibles de su dimensión o de una anterior, salvo ella misma.
 */
export function conditionCandidates(
  config: RecipeVariableConfig,
  configs: readonly RecipeVariableConfig[],
): string[] {
  return configs
    .filter(
      (other) =>
        other.signalVariableName !== config.signalVariableName &&
        isVisibleMode(other.mode) &&
        other.dimension <= config.dimension,
    )
    .map((other) => other.signalVariableName);
}

/** Propuesta leída del comentario de la GVL (spec 26, "Consultar la receta base"). */
export type CommentSuggestion = {
  options: RecipeOption[] | null;
  booleanLabels: BooleanLabels | null;
};

const OPTION_PAIR = /^\s*(-?\d+)\s*[-–—=:]\s*(.+?)\s*$/;

/**
 * Lee del comentario de la GVL una lista de opciones cuando sigue el patrón
 * «N opciones: 0 - Texto / 1 - Texto…». Para enteros propone opciones (que
 * caben en el tipo); para `Boolean` con exactamente 0 y 1, los textos de
 * `false`/`true`. Cualquier otra cosa no propone nada.
 */
export function suggestFromComment(comment: string | null, dataType: string): CommentSuggestion {
  const none: CommentSuggestion = { options: null, booleanLabels: null };
  if (!comment) {
    return none;
  }
  const text = comment.normalize('NFC');
  const marker = /opci[oó]n(es)?\s*:/i.exec(text);
  if (!marker) {
    return none;
  }
  const parts = text
    .slice(marker.index + marker[0].length)
    .split(/[/\n;]/)
    .map((part) => part.trim())
    .filter(Boolean);
  const options: RecipeOption[] = [];
  for (const part of parts) {
    const match = OPTION_PAIR.exec(part);
    if (!match) {
      return none;
    }
    options.push({ value: Number(match[1]), label: match[2].slice(0, MAX_OPTION_LABEL_LENGTH) });
  }
  if (
    options.length < MIN_TEMPLATE_OPTIONS ||
    new Set(options.map((option) => option.value)).size !== options.length
  ) {
    return none;
  }
  if (dataType === 'Boolean') {
    const falseOption = options.find((option) => option.value === 0);
    const trueOption = options.find((option) => option.value === 1);
    return options.length === 2 && falseOption && trueOption
      ? {
          options: null,
          booleanLabels: {
            falseLabel: falseOption.label.slice(0, MAX_BOOLEAN_LABEL_LENGTH),
            trueLabel: trueOption.label.slice(0, MAX_BOOLEAN_LABEL_LENGTH),
          },
        }
      : none;
  }
  if (!isIntegerDataType(dataType) || options.length > MAX_TEMPLATE_OPTIONS) {
    return none;
  }
  const fits = options.every((option) => validateWriteValue({ dataType }, option.value).ok);
  return fits ? { options, booleanLabels: null } : none;
}

/** Variable tal como se pinta en el formulario de recetas (specs 26 y 27, `GET …/recipe-variables`). */
export type RecipeFormVariable = RecipeVariable & {
  mode: 'EDITABLE' | 'FIXED_VISIBLE';
  label: string | null;
  helpText: string | null;
  unit: string | null;
  decimals: number | null;
  minLength: number | null;
  maxLength: number | null;
  booleanLabels: BooleanLabels | null;
  options: RecipeOption[] | null;
  defaultValue: RecipeValue | null;
  fixedValue: RecipeValue | null;
  dimension: number;
  repeatsDimension: boolean;
  conditionGroups: ConditionGroup[] | null;
};

/** Una dimensión tal como la usa el formulario de recetas (spec 27). */
export type RecipeFormDimension = Omit<ResolvedDimension, 'layout'>;

export type RecipeFormDefinition = {
  category: { id: string; name: string } | null;
  /** Solo las visibles (`EDITABLE` y `FIXED_VISIBLE`), en el orden de la GVL, con reglas efectivas. */
  variables: RecipeFormVariable[];
  dimensions: RecipeFormDimension[];
  layouts: RecipeDimensionLayout[];
  excludedCount: number;
  /** Variables que no aparecen: fijas ocultas, ocultas y sin configurar. */
  hiddenCount: number;
  isTemplateValid: boolean;
};

/**
 * Lo que necesita el formulario de recetas (spec 26, criterio backend 10; spec
 * 27, criterio backend 9): las variables visibles con sus reglas efectivas, su
 * dimensión, su bucle y sus condiciones, las dimensiones y su disposición. Los
 * valores de las `FIXED_HIDDEN` y los `valueWhenHidden` no salen de aquí.
 */
export function buildRecipeForm(
  set: {
    category: { id: string; name: string } | null;
    variables: RecipeVariable[];
    excludedCount: number;
  },
  template: ResolvedRecipeTemplate,
): RecipeFormDefinition {
  const configs = new Map(template.configs.map((config) => [config.signalVariableName, config]));
  const variables: RecipeFormVariable[] = [];
  for (const variable of set.variables) {
    const config = configs.get(variable.signalVariableName);
    if (!config || (config.mode !== 'EDITABLE' && config.mode !== 'FIXED_VISIBLE')) {
      continue;
    }
    const rules = effectiveRules(variable, config);
    variables.push({
      ...variable,
      min: rules.min,
      max: rules.max,
      mode: config.mode,
      label: config.label,
      helpText: config.helpText,
      unit: config.unit,
      decimals: rules.decimals ?? null,
      minLength: rules.minLength ?? null,
      maxLength: rules.maxLength ?? null,
      booleanLabels: config.booleanLabels,
      options: config.options,
      defaultValue: config.mode === 'EDITABLE' ? config.defaultValue : null,
      fixedValue: config.mode === 'FIXED_VISIBLE' ? config.fixedValue : null,
      dimension: config.dimension,
      repeatsDimension: config.repeatsDimension,
      conditionGroups: config.conditionGroups,
    });
  }
  const inUse = new Set(template.dimensions.map((dimension) => dimension.number));
  return {
    category: set.category,
    variables,
    dimensions: template.dimensions.map((dimension) => ({
      number: dimension.number,
      name: dimension.name,
      titleVariable: dimension.titleVariable,
      repeatVariable: dimension.repeatVariable,
    })),
    layouts: template.layouts.filter((layout) => inUse.has(layout.dimension)),
    excludedCount: set.excludedCount,
    hiddenCount: set.variables.length - variables.length,
    isTemplateValid: template.isValid,
  };
}
