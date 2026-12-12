import { RecipeValue } from './recipe.model';

/**
 * Entidades de docs/specs/26-receta-base.md, ampliadas por
 * docs/specs/27-dimensiones-subrecetas.md, tal como las devuelve la API
 * (docs/11-api-rest.md, "Recipe").
 */
export type RecipeVariableMode = 'EDITABLE' | 'FIXED_VISIBLE' | 'FIXED_HIDDEN' | 'HIDDEN';

export interface RecipeOption {
  value: number;
  label: string;
}

export interface BooleanLabels {
  falseLabel: string;
  trueLabel: string;
}

/** Operadores de una condición de visibilidad (spec 27, "Condiciones"). */
export type ConditionOperator =
  'EQUALS' | 'NOT_EQUALS' | 'IN' | 'NOT_IN' | 'GT' | 'GTE' | 'LT' | 'LTE';

export type ConditionValue = RecipeValue | RecipeValue[];

/** «`signalVariableName` `operator` `value`», mirando el valor de otra variable. */
export interface RecipeCondition {
  signalVariableName: string;
  operator: ConditionOperator;
  value: ConditionValue;
}

/** Y entre las condiciones de un grupo; O entre los grupos de una variable. */
export interface ConditionGroup {
  conditions: RecipeCondition[];
}

/** Configuración de una variable en la receta base. `null` = sin configurar. */
export interface RecipeVariableConfig {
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
  /** De 1 a 4 (spec 27). */
  dimension: number;
  /** Variable de bucle: su valor es el número de subrecetas de la dimensión siguiente. */
  repeatsDimension: boolean;
  /** Sin grupos, la variable se ve siempre. */
  conditionGroups: ConditionGroup[] | null;
  /** Lo que llega a la máquina cuando sus condiciones la ocultan. */
  valueWhenHidden: RecipeValue | null;
}

export type RecipeConfigField = Exclude<keyof RecipeVariableConfig, 'mode'>;

export type RecipeLayoutItemType = 'TITLE' | 'VARIABLE' | 'TEXT' | 'SPACER';

export interface RecipeLayoutItem {
  type: RecipeLayoutItemType;
  /** Ancho en columnas de 12: 3, 4, 6, 8, 9 o 12. */
  span: number;
  text?: string;
  signalVariableName?: string;
}

export interface RecipeLayout {
  rows: { items: RecipeLayoutItem[] }[];
}

/** Disposición de una dimensión (spec 27). */
export interface RecipeDimensionLayout extends RecipeLayout {
  dimension: number;
}

/** Nombre y variable de título de una dimensión repetida (2 a 4). */
export interface RecipeDimensionSettings {
  number: number;
  name: string;
  titleVariable: string | null;
}

/** Una variable de receta en la pantalla de la receta base. */
export interface RecipeTemplateVariable {
  signalVariableName: string;
  dataType: string;
  comment: string | null;
  mappingMin: number | null;
  mappingMax: number | null;
  isUnconfigured: boolean;
  suggestedOptions: RecipeOption[] | null;
  suggestedBooleanLabels: BooleanLabels | null;
  /** Variables a las que puede referirse una condición suya, según lo guardado (spec 27). */
  conditionCandidates?: string[];
  config: RecipeVariableConfig;
}

export interface StaleTemplateConfig {
  signalVariableName: string;
  field: RecipeConfigField;
  reason: string;
  rangeReason?: string;
  valueReason?: string;
  repeatReason?: string;
}

export interface RecipeTemplate {
  category: { id: string; name: string } | null;
  isDefault: boolean;
  version: number;
  updatedAt: string | null;
  updatedByEmail: string | null;
  variables: RecipeTemplateVariable[];
  dimensions: RecipeDimensionSettings[];
  layouts: RecipeDimensionLayout[];
  removedVariables: string[];
  staleConfig: StaleTemplateConfig[];
  excludedCount: number;
}

export interface RecipeTemplateRequest {
  variables: (RecipeVariableConfig & { signalVariableName: string })[];
  dimensions: RecipeDimensionSettings[];
  layouts: RecipeDimensionLayout[];
}

export interface RecipeTemplateImpact {
  recipesBecomingIncomplete: number;
  activeRecipeBecomingIncomplete: { id: string; title: string } | null;
  examples: string[];
}

/** Problema devuelto por el Backend en `400 INVALID_RECIPE_TEMPLATE`. */
export interface RecipeTemplateIssue {
  signalVariableName?: string;
  field?: RecipeConfigField;
  /** Dimensión del problema (disposición o ajustes de dimensión, spec 27). */
  dimension?: number;
  row?: number;
  item?: number;
  reason: string;
  rangeReason?: string;
  valueReason?: string;
  repeatReason?: string;
  /** Grupo y condición (índices) de un `INVALID_CONDITION`. */
  group?: number;
  condition?: number;
  conditionReason?: string;
  cycle?: string[];
  min?: number;
  max?: number;
}
