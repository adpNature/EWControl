import type {
  BooleanLabels,
  ConditionGroup,
  RecipeDimensionLayout,
  RecipeOption,
} from './recipe-template.model';

/**
 * Entidades de docs/specs/25-recetas.md, ampliadas por docs/specs/26-receta-base.md
 * y docs/specs/27-dimensiones-subrecetas.md, tal como las devuelve la API
 * (docs/11-api-rest.md, "Recipe").
 */
export type RecipeValue = number | boolean | string;

export interface RecipeValueEntry {
  signalVariableName: string;
  value: RecipeValue;
}

/**
 * Variable de la categoría «Programación para la receta», en el orden de la
 * GVL, con las reglas efectivas de la receta base (spec 26: `min`/`max` ya
 * resueltos). Los campos opcionales faltan o son `null` si no se configuran.
 */
export interface RecipeVariable {
  signalVariableName: string;
  dataType: string;
  comment: string | null;
  min: number | null;
  max: number | null;
  /** `FIXED_VISIBLE` se muestra en solo lectura y no se guarda en la receta. */
  mode?: 'EDITABLE' | 'FIXED_VISIBLE';
  label?: string | null;
  helpText?: string | null;
  unit?: string | null;
  decimals?: number | null;
  minLength?: number | null;
  maxLength?: number | null;
  booleanLabels?: BooleanLabels | null;
  options?: RecipeOption[] | null;
  defaultValue?: RecipeValue | null;
  fixedValue?: RecipeValue | null;
  /** Dimensión de la variable (spec 27). Sin ella, la 1. */
  dimension?: number;
  /** Variable de bucle: su valor es el número de subrecetas de la dimensión siguiente. */
  repeatsDimension?: boolean;
  /** Sin grupos se ve siempre (Y dentro de un grupo, O entre grupos). */
  conditionGroups?: ConditionGroup[] | null;
}

/** Una dimensión del formulario (spec 27): la 1 es la receta. */
export interface RecipeFormDimension {
  number: number;
  /** `null` en la dimensión 1. */
  name: string | null;
  titleVariable: string | null;
  /** Variable de bucle de esta dimensión: cuántas subrecetas tiene la siguiente. */
  repeatVariable: string | null;
}

/** Lo que necesita el formulario de recetas (`GET …/recipe-variables`). */
export interface RecipeVariableSet {
  category: { id: string; name: string } | null;
  /** Solo las visibles: editables y fijas visibles. */
  variables: RecipeVariable[];
  excludedCount: number;
  /** Dimensiones en uso (spec 27). Sin ellas, solo la 1. */
  dimensions?: RecipeFormDimension[];
  /** Disposición de cada dimensión (spec 27). Sin ella, lista en el orden de la GVL. */
  layouts?: RecipeDimensionLayout[];
  /** Variables que no aparecen: fijas ocultas, ocultas y sin configurar. */
  hiddenCount?: number;
  /** `false` si algún valor fijo de la receta base ya no vale: no se puede activar. */
  isTemplateValid?: boolean;
}

export type RecipeValueIssueReason =
  | 'MISSING'
  | 'NOT_A_RECIPE_VARIABLE'
  | 'NOT_EDITABLE'
  | 'WRONG_DIMENSION'
  | 'DUPLICATED'
  | 'TYPE_MISMATCH'
  | 'OUT_OF_RANGE'
  | 'NOT_AN_OPTION'
  | 'TOO_MANY_DECIMALS'
  | 'INVALID_LENGTH'
  | 'SUBRECIPE_COUNT_MISMATCH'
  | 'UNEXPECTED_SUBRECIPES'
  | 'TOO_MANY_SUBRECIPES';

/** Índices desde la raíz: `[]` es la receta, `[1, 0]` la primera subreceta de la segunda. */
export type RecipePath = number[];

/** Un nodo de la receta: la raíz (dimensión 1) o una subreceta (spec 27). */
export interface RecipeNode {
  values: RecipeValueEntry[];
  subrecipes: RecipeNode[];
}

export interface RecipeValueIssue {
  /** Falta en respuestas anteriores a la spec 27: equivale a `[]`. */
  path?: RecipePath;
  /** Falta en los problemas de una subreceta entera (`UNEXPECTED_SUBRECIPES`…). */
  signalVariableName?: string;
  reason: RecipeValueIssueReason;
  min?: number;
  max?: number;
  minLength?: number;
  maxLength?: number;
  expected?: number;
  actual?: number;
}

export interface StaleRecipeValue extends RecipeValueEntry {
  path?: RecipePath;
  reason: RecipeValueIssueReason;
  expected?: number;
  actual?: number;
}

export interface MissingRecipeVariable {
  path: RecipePath;
  signalVariableName: string;
}

export interface IgnoredRecipeValue extends RecipeValueEntry {
  path?: RecipePath;
  reason?: 'NOT_EDITABLE' | 'HIDDEN_BY_CONDITION';
}

/** Lo que llegaría a la máquina con esta receta (specs 26 y 27). */
export interface EffectiveRecipeValue extends RecipeValueEntry {
  source: 'RECIPE' | 'FIXED' | 'WHEN_HIDDEN';
}

/** Árbol de lo que llegaría a la máquina (spec 27). */
export interface EffectiveRecipeNode {
  values: EffectiveRecipeValue[];
  subrecipes: (EffectiveRecipeNode & { title: string })[];
}

/** Fila del listado. */
export interface RecipeSummary {
  id: string;
  title: string;
  description: string | null;
  isActivated: boolean;
  activatedAt: string | null;
  isComplete: boolean;
  updatedAt: string;
  updatedByEmail: string;
}

export interface Recipe {
  id: string;
  machineId: string;
  title: string;
  description: string | null;
  values: RecipeValueEntry[];
  /** Subrecetas de la dimensión 2 en adelante (spec 27). */
  subrecipes?: RecipeNode[];
  missingVariables: MissingRecipeVariable[];
  staleValues: StaleRecipeValue[];
  /** Valores que ya no son editables u ocultos por condición: se quitan al guardar. */
  ignoredValues?: IgnoredRecipeValue[];
  /** `null` si la receta no está completa o la receta base no es válida. */
  effectiveValues?: EffectiveRecipeNode | null;
  isComplete: boolean;
  isActivated: boolean;
  activatedAt: string | null;
  activatedByEmail: string | null;
  version: number;
  createdAt: string;
  createdByEmail: string;
  updatedAt: string;
  updatedByEmail: string;
}

export interface RecipeRequest {
  title: string;
  description?: string | null;
  values: RecipeValueEntry[];
  subrecipes: RecipeNode[];
}
