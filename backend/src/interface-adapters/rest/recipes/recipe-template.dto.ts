import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  Min,
  Validate,
  ValidateNested,
  ValidatorConstraint,
  ValidatorConstraintInterface,
} from 'class-validator';
import {
  CONDITION_OPERATORS,
  type ConditionOperator,
  type ConditionValue,
  MAX_CONDITION_LIST_VALUES,
} from '../../../entities/recipe-conditions.vo';
import {
  MAX_BOOLEAN_LABEL_LENGTH,
  MAX_LAYOUT_ROWS,
  MAX_LAYOUT_TEXT_LENGTH,
  MAX_OPTION_LABEL_LENGTH,
  MAX_TEMPLATE_HELP_TEXT_LENGTH,
  MAX_TEMPLATE_LABEL_LENGTH,
  MAX_TEMPLATE_OPTIONS,
  MAX_TEMPLATE_UNIT_LENGTH,
  RECIPE_LAYOUT_ITEM_TYPES,
  RECIPE_VARIABLE_MODES,
  type RecipeLayoutItemType,
  type RecipeVariableMode,
} from '../../../entities/recipe-template.vo';
import type { RecipeValue } from '../../../entities/recipe.vo';
import { IsRecipeValueConstraint } from './recipe.dto';

const NOT_BLANK = /\S/;
const FINITE = { allowNaN: false, allowInfinity: false };
/**
 * Topes de tamaño del body, holgados: los límites del modelo (5 grupos, 10
 * condiciones por grupo) los comprueba el dominio para devolver su motivo concreto (spec 27).
 */
const MAX_GROUPS_IN_BODY = 20;
const MAX_CONDITIONS_IN_BODY = 50;

/** El valor de una condición es un escalar o, para «es uno de», una lista de hasta 50 escalares. */
@ValidatorConstraint({ name: 'IsConditionValue', async: false })
export class IsConditionValueConstraint implements ValidatorConstraintInterface {
  private readonly scalar = new IsRecipeValueConstraint();

  validate(value: unknown): boolean {
    if (Array.isArray(value)) {
      return (
        value.length <= MAX_CONDITION_LIST_VALUES &&
        value.every((item) => this.scalar.validate(item))
      );
    }
    return this.scalar.validate(value);
  }

  defaultMessage(): string {
    return 'value debe ser un número, un booleano, un texto o una lista de hasta 50 de ellos.';
  }
}

/** Una condición de visibilidad (docs/specs/27-dimensiones-subrecetas.md, "Condiciones"). */
export class RecipeConditionDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  signalVariableName: string;

  @IsIn(CONDITION_OPERATORS)
  operator: ConditionOperator;

  @Validate(IsConditionValueConstraint)
  value: ConditionValue;
}

export class ConditionGroupDto {
  @IsArray()
  @ArrayMaxSize(MAX_CONDITIONS_IN_BODY)
  @ValidateNested({ each: true })
  @Type(() => RecipeConditionDto)
  conditions: RecipeConditionDto[];
}

/** Nombre y variable de título de una dimensión repetida (spec 27, "Dimensiones"). */
export class RecipeDimensionSettingsDto {
  @IsInt()
  number: number;

  @IsString()
  @MaxLength(100)
  name: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  titleVariable?: string | null;
}

export class BooleanLabelsDto {
  @IsString()
  @Matches(NOT_BLANK)
  @MaxLength(MAX_BOOLEAN_LABEL_LENGTH)
  falseLabel: string;

  @IsString()
  @Matches(NOT_BLANK)
  @MaxLength(MAX_BOOLEAN_LABEL_LENGTH)
  trueLabel: string;
}

export class RecipeOptionDto {
  @IsNumber(FINITE)
  value: number;

  @IsString()
  @Matches(NOT_BLANK)
  @MaxLength(MAX_OPTION_LABEL_LENGTH)
  label: string;
}

/**
 * Configuración de una variable (docs/specs/26-receta-base.md, "Configuración de
 * una variable"). Aquí solo se comprueban forma y tamaños; qué campos aplican a
 * cada tipo y modo, rangos y valores los valida el dominio contra la variable.
 */
export class RecipeVariableConfigDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  signalVariableName: string;

  @IsIn(RECIPE_VARIABLE_MODES)
  mode: RecipeVariableMode;

  @IsOptional()
  @IsString()
  @MaxLength(MAX_TEMPLATE_LABEL_LENGTH)
  label?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(MAX_TEMPLATE_HELP_TEXT_LENGTH)
  helpText?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(MAX_TEMPLATE_UNIT_LENGTH)
  unit?: string | null;

  @IsOptional()
  @IsInt()
  decimals?: number | null;

  @IsOptional()
  @IsNumber(FINITE)
  min?: number | null;

  @IsOptional()
  @IsNumber(FINITE)
  max?: number | null;

  @IsOptional()
  @IsInt()
  minLength?: number | null;

  @IsOptional()
  @IsInt()
  maxLength?: number | null;

  @IsOptional()
  @ValidateNested()
  @Type(() => BooleanLabelsDto)
  booleanLabels?: BooleanLabelsDto | null;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_TEMPLATE_OPTIONS)
  @ValidateNested({ each: true })
  @Type(() => RecipeOptionDto)
  options?: RecipeOptionDto[] | null;

  @IsOptional()
  @Validate(IsRecipeValueConstraint)
  defaultValue?: RecipeValue | null;

  @IsOptional()
  @Validate(IsRecipeValueConstraint)
  fixedValue?: RecipeValue | null;

  /** Por defecto 1 (spec 27). */
  @IsOptional()
  @IsInt()
  dimension?: number;

  @IsOptional()
  @IsBoolean()
  repeatsDimension?: boolean;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_GROUPS_IN_BODY)
  @ValidateNested({ each: true })
  @Type(() => ConditionGroupDto)
  conditionGroups?: ConditionGroupDto[] | null;

  @IsOptional()
  @Validate(IsRecipeValueConstraint)
  valueWhenHidden?: RecipeValue | null;
}

export class RecipeLayoutItemDto {
  @IsIn(RECIPE_LAYOUT_ITEM_TYPES)
  type: RecipeLayoutItemType;

  @IsInt()
  span: number;

  @IsOptional()
  @IsString()
  @MaxLength(MAX_LAYOUT_TEXT_LENGTH)
  text?: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  signalVariableName?: string;
}

export class RecipeLayoutRowDto {
  @IsArray()
  @ArrayMaxSize(12)
  @ValidateNested({ each: true })
  @Type(() => RecipeLayoutItemDto)
  items: RecipeLayoutItemDto[];
}

/** Disposición del formulario de una dimensión (spec 27, "Disposición por dimensión"). */
export class RecipeDimensionLayoutDto {
  @IsInt()
  dimension: number;

  @IsArray()
  @ArrayMaxSize(MAX_LAYOUT_ROWS)
  @ValidateNested({ each: true })
  @Type(() => RecipeLayoutRowDto)
  rows: RecipeLayoutRowDto[];
}

/** Body de `POST …/recipe-template/impact`: la receta base propuesta. */
export class RecipeTemplateContentDto {
  @IsArray()
  @ArrayMaxSize(500)
  @ValidateNested({ each: true })
  @Type(() => RecipeVariableConfigDto)
  variables: RecipeVariableConfigDto[];

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(10)
  @ValidateNested({ each: true })
  @Type(() => RecipeDimensionSettingsDto)
  dimensions?: RecipeDimensionSettingsDto[];

  @IsArray()
  @ArrayMaxSize(10)
  @ValidateNested({ each: true })
  @Type(() => RecipeDimensionLayoutDto)
  layouts: RecipeDimensionLayoutDto[];
}

/** Body de `PUT …/recipe-template`: la receta base y la `version` que se leyó (0 = la por defecto). */
export class SaveRecipeTemplateDto extends RecipeTemplateContentDto {
  @IsInt()
  @Min(0)
  version: number;
}
