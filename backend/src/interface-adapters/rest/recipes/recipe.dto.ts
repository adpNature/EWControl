import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsInt,
  IsNotEmpty,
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
  MAX_RECIPE_DESCRIPTION_LENGTH,
  MAX_RECIPE_TITLE_LENGTH,
  type RecipeValue,
} from '../../../entities/recipe.vo';
import { PaginationQueryDto } from '../shared/pagination-query.dto';

/** El valor es un escalar; tipo y límites concretos los valida el use-case contra la variable. */
@ValidatorConstraint({ name: 'IsRecipeValue', async: false })
export class IsRecipeValueConstraint implements ValidatorConstraintInterface {
  validate(value: unknown): boolean {
    return (
      typeof value === 'boolean' ||
      typeof value === 'string' ||
      (typeof value === 'number' && Number.isFinite(value))
    );
  }

  defaultMessage(): string {
    return 'value debe ser un número, un booleano o un texto.';
  }
}

export class RecipeValueDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  signalVariableName: string;

  @Validate(IsRecipeValueConstraint)
  value: RecipeValue;
}

const MAX_SUBRECIPES_PER_LEVEL = 50;

/**
 * Subrecetas de la dimensión 4 (docs/specs/27-dimensiones-subrecetas.md): la
 * última, así que no admite más subrecetas. La profundidad la limitan los propios
 * tipos (niveles 2, 3 y 4), no una recursión sin fondo.
 */
export class SubrecipeLevel4Dto {
  @IsArray()
  @ArrayMaxSize(500)
  @ValidateNested({ each: true })
  @Type(() => RecipeValueDto)
  values: RecipeValueDto[];

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(0)
  subrecipes?: never[];
}

export class SubrecipeLevel3Dto {
  @IsArray()
  @ArrayMaxSize(500)
  @ValidateNested({ each: true })
  @Type(() => RecipeValueDto)
  values: RecipeValueDto[];

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_SUBRECIPES_PER_LEVEL)
  @ValidateNested({ each: true })
  @Type(() => SubrecipeLevel4Dto)
  subrecipes?: SubrecipeLevel4Dto[];
}

export class SubrecipeLevel2Dto {
  @IsArray()
  @ArrayMaxSize(500)
  @ValidateNested({ each: true })
  @Type(() => RecipeValueDto)
  values: RecipeValueDto[];

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_SUBRECIPES_PER_LEVEL)
  @ValidateNested({ each: true })
  @Type(() => SubrecipeLevel3Dto)
  subrecipes?: SubrecipeLevel3Dto[];
}

/** Body de `POST /api/v1/machines/:machineId/recipes` (docs/specs/25-recetas.md y 27). */
export class CreateRecipeDto {
  @IsString()
  @Matches(/\S/, { message: 'title no puede estar vacío.' })
  @MaxLength(MAX_RECIPE_TITLE_LENGTH)
  title: string;

  @IsOptional()
  @IsString()
  @MaxLength(MAX_RECIPE_DESCRIPTION_LENGTH)
  description?: string | null;

  @IsArray()
  @ArrayMaxSize(500)
  @ValidateNested({ each: true })
  @Type(() => RecipeValueDto)
  values: RecipeValueDto[];

  /** Subrecetas de la dimensión 2 (spec 27); sin bucles se puede omitir. */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_SUBRECIPES_PER_LEVEL)
  @ValidateNested({ each: true })
  @Type(() => SubrecipeLevel2Dto)
  subrecipes?: SubrecipeLevel2Dto[];
}

/** Body de `PUT .../recipes/:recipeId`: el contenido completo y la `version` que se leyó. */
export class UpdateRecipeDto extends CreateRecipeDto {
  @IsInt()
  @Min(1)
  version: number;
}

/** Query de `GET .../recipes`: paginación estándar y buscador. */
export class ListRecipesQueryDto extends PaginationQueryDto {
  @IsOptional()
  @IsString()
  @MaxLength(100)
  search?: string;
}
