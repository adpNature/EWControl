import {
  blankVariableConfig,
  type RecipeLayout,
  type RecipeTemplateContent,
  type RecipeVariableConfig,
} from '../../src/entities/recipe-template.vo';
import type { RecipeNode } from '../../src/entities/recipe-tree.vo';
import type { RecipeVariable } from '../../src/entities/recipe.vo';

/**
 * Ejemplo de referencia de docs/specs/27-dimensiones-subrecetas.md ("Flujo
 * principal"): receta con bobinados, un desplegable, un bucle, un valor fijo
 * oculto y condiciones combinadas. No es código de producción.
 */

export function recipeVariable(
  signalVariableName: string,
  dataType: string,
  limits: { min?: number; max?: number } = {},
): RecipeVariable {
  return {
    signalVariableName,
    dataType,
    comment: null,
    min: limits.min ?? null,
    max: limits.max ?? null,
  };
}

export const EXAMPLE_VARIABLES: RecipeVariable[] = [
  recipeVariable('sNombreReceta', 'String'),
  recipeVariable('iTipoBobinado', 'Int16'),
  recipeVariable('iNumBobinados', 'Int16'),
  recipeVariable('xResetAcumular', 'Boolean'),
  recipeVariable('rAceleracion', 'Float'),
  recipeVariable('sNombreBobinado', 'String'),
  recipeVariable('rEspiras', 'Float', { min: 0, max: 10000 }),
  recipeVariable('rPosicionInicial', 'Float'),
  recipeVariable('rTopeDerecho', 'Float'),
  recipeVariable('xPiramidal', 'Boolean'),
  recipeVariable('rPiramidalTramoTopeIzquierdo', 'Float'),
];

export function templateConfig(
  name: string,
  mode: RecipeVariableConfig['mode'],
  extra: Partial<RecipeVariableConfig> = {},
): RecipeVariableConfig {
  return { ...blankVariableConfig(name, mode), ...extra };
}

export function layoutVariable(name: string, span = 4) {
  return { type: 'VARIABLE' as const, span, signalVariableName: name };
}

export function layoutRow(...items: RecipeLayout['rows'][number]['items']) {
  return { items };
}

export const TIPO_OPTIONS = [
  { value: 0, label: 'A' },
  { value: 1, label: 'B' },
  { value: 2, label: 'C' },
];

export function exampleConfigs(): RecipeVariableConfig[] {
  return [
    templateConfig('sNombreReceta', 'EDITABLE'),
    templateConfig('iTipoBobinado', 'EDITABLE', { options: TIPO_OPTIONS }),
    templateConfig('iNumBobinados', 'EDITABLE', { min: 1, max: 10, repeatsDimension: true }),
    templateConfig('xResetAcumular', 'EDITABLE'),
    templateConfig('rAceleracion', 'FIXED_HIDDEN', { fixedValue: 50 }),
    templateConfig('sNombreBobinado', 'EDITABLE', { dimension: 2 }),
    templateConfig('rEspiras', 'EDITABLE', {
      dimension: 2,
      conditionGroups: [
        { conditions: [{ signalVariableName: 'iTipoBobinado', operator: 'EQUALS', value: 2 }] },
      ],
      valueWhenHidden: 0,
    }),
    templateConfig('rPosicionInicial', 'EDITABLE', { dimension: 2 }),
    templateConfig('rTopeDerecho', 'EDITABLE', { dimension: 2 }),
    templateConfig('xPiramidal', 'EDITABLE', { dimension: 2 }),
    templateConfig('rPiramidalTramoTopeIzquierdo', 'EDITABLE', {
      dimension: 2,
      conditionGroups: [
        {
          conditions: [
            { signalVariableName: 'iTipoBobinado', operator: 'IN', value: [1, 2] },
            { signalVariableName: 'xPiramidal', operator: 'EQUALS', value: true },
          ],
        },
      ],
      valueWhenHidden: 0,
    }),
  ];
}

export function exampleTemplate(
  configs: RecipeVariableConfig[] = exampleConfigs(),
): RecipeTemplateContent {
  return {
    variables: configs,
    dimensions: [{ number: 2, name: 'Bobinado', titleVariable: 'sNombreBobinado' }],
    layouts: [
      {
        dimension: 1,
        rows: [
          layoutRow(
            layoutVariable('sNombreReceta'),
            layoutVariable('iTipoBobinado'),
            layoutVariable('iNumBobinados'),
          ),
          layoutRow(layoutVariable('xResetAcumular')),
        ],
      },
      {
        dimension: 2,
        rows: [
          layoutRow(
            layoutVariable('sNombreBobinado'),
            layoutVariable('rEspiras'),
            layoutVariable('rPosicionInicial'),
          ),
          layoutRow(
            layoutVariable('rTopeDerecho'),
            layoutVariable('xPiramidal'),
            layoutVariable('rPiramidalTramoTopeIzquierdo'),
          ),
        ],
      },
    ],
  };
}

/** La receta «Bobina 120 mm tipo C» del ejemplo, con dos bobinados. */
export function exampleRecipe(): RecipeNode {
  return {
    values: [
      { signalVariableName: 'sNombreReceta', value: 'Bobinado' },
      { signalVariableName: 'iTipoBobinado', value: 2 },
      { signalVariableName: 'iNumBobinados', value: 2 },
      { signalVariableName: 'xResetAcumular', value: true },
    ],
    subrecipes: [
      {
        values: [
          { signalVariableName: 'sNombreBobinado', value: 'Primario' },
          { signalVariableName: 'rEspiras', value: 3 },
          { signalVariableName: 'rPosicionInicial', value: 0 },
          { signalVariableName: 'rTopeDerecho', value: 10 },
          { signalVariableName: 'xPiramidal', value: true },
          { signalVariableName: 'rPiramidalTramoTopeIzquierdo', value: 2.5 },
        ],
        subrecipes: [],
      },
      {
        values: [
          { signalVariableName: 'sNombreBobinado', value: 'Secundario' },
          { signalVariableName: 'rEspiras', value: 5 },
          { signalVariableName: 'rPosicionInicial', value: 1 },
          { signalVariableName: 'rTopeDerecho', value: 12 },
          { signalVariableName: 'xPiramidal', value: false },
        ],
        subrecipes: [],
      },
    ],
  };
}
