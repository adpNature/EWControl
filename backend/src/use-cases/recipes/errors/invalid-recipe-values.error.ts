import type { RecipeTreeIssue } from '../../../entities/recipe-tree.vo';

/**
 * docs/specs/25-recetas.md, criterio backend 4: lleva todos los problemas, por
 * variable; con la spec 27, cada uno con la ruta (`path`) de su subreceta.
 */
export class InvalidRecipeValuesError extends Error {
  constructor(readonly issues: RecipeTreeIssue[]) {
    super('Los valores de la receta no son válidos.');
    this.name = 'InvalidRecipeValuesError';
  }
}
