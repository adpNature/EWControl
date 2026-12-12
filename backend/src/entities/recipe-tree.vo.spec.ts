import { describe, expect, it } from 'vitest';
import {
  EXAMPLE_VARIABLES,
  exampleConfigs,
  exampleRecipe,
  exampleTemplate,
  templateConfig,
} from '../../test/support/recipe-example';
import { resolveRecipeTemplate, type RecipeVariableConfig } from './recipe-template.vo';
import {
  assessRecipeTree,
  computeTemplateImpact,
  countSubrecipes,
  effectiveRecipeTree,
  MAX_SUBRECIPES,
  type RecipeNode,
  validateRecipeTree,
} from './recipe-tree.vo';

function resolved(configs: RecipeVariableConfig[] = exampleConfigs()) {
  return resolveRecipeTemplate(exampleTemplate(configs), EXAMPLE_VARIABLES);
}

function withConfig(name: string, change: Partial<RecipeVariableConfig>): RecipeVariableConfig[] {
  return exampleConfigs().map((config) =>
    config.signalVariableName === name ? { ...config, ...change } : config,
  );
}

function setValue(node: RecipeNode, name: string, value: RecipeNode['values'][number]['value']) {
  node.values = node.values.map((entry) =>
    entry.signalVariableName === name ? { ...entry, value } : entry,
  );
}

function withoutValue(node: RecipeNode, name: string) {
  node.values = node.values.filter((entry) => entry.signalVariableName !== name);
}

/** Receta base sin dimensiones: todo en la dimensión 1 y sin bucle. */
function flatConfigs(): RecipeVariableConfig[] {
  return [
    templateConfig('sNombreReceta', 'EDITABLE'),
    templateConfig('iNumBobinados', 'EDITABLE', { min: 1, max: 10 }),
  ];
}

function flatResolved() {
  return resolveRecipeTemplate(
    { variables: flatConfigs(), dimensions: [], layouts: [{ dimension: 1, rows: [] }] },
    EXAMPLE_VARIABLES,
  );
}

describe('el ejemplo de referencia de la spec 27', () => {
  it('la receta base es válida', () => {
    expect(resolved().isValid).toBe(true);
  });

  it('la receta con dos bobinados está completa y no aparta nada', () => {
    const assessment = assessRecipeTree(exampleRecipe(), resolved());
    expect(assessment).toMatchObject({
      missingVariables: [],
      staleValues: [],
      ignoredValues: [],
      isComplete: true,
    });
    expect(assessment.subrecipes).toHaveLength(2);
  });
});

describe('assessRecipeTree (spec 27, "Receta completa")', () => {
  it('una variable editable visible sin valor en una subreceta falta con su ruta', () => {
    const recipe = exampleRecipe();
    withoutValue(recipe.subrecipes[1], 'rTopeDerecho');
    const assessment = assessRecipeTree(recipe, resolved());
    expect(assessment.missingVariables).toEqual([
      { path: [1], signalVariableName: 'rTopeDerecho' },
    ]);
    expect(assessment.isComplete).toBe(false);
  });

  it('las condiciones miran la propia subreceta, no la hermana', () => {
    const recipe = exampleRecipe();
    // El bobinado 2 tiene xPiramidal = false: su tramo no se pide aunque el 1 sea piramidal.
    expect(assessRecipeTree(recipe, resolved()).missingVariables).toEqual([]);
    withoutValue(recipe.subrecipes[0], 'rPiramidalTramoTopeIzquierdo');
    expect(assessRecipeTree(recipe, resolved()).missingVariables).toEqual([
      { path: [0], signalVariableName: 'rPiramidalTramoTopeIzquierdo' },
    ]);
  });

  it('las condiciones miran la dimensión anterior: con tipo A no se piden espiras y se apartan', () => {
    const recipe = exampleRecipe();
    setValue(recipe, 'iTipoBobinado', 0);
    const assessment = assessRecipeTree(recipe, resolved());
    expect(assessment.isComplete).toBe(true);
    expect(assessment.ignoredValues).toEqual([
      { path: [0], signalVariableName: 'rEspiras', value: 3, reason: 'HIDDEN_BY_CONDITION' },
      {
        path: [0],
        signalVariableName: 'rPiramidalTramoTopeIzquierdo',
        value: 2.5,
        reason: 'HIDDEN_BY_CONDITION',
      },
      { path: [1], signalVariableName: 'rEspiras', value: 5, reason: 'HIDDEN_BY_CONDITION' },
    ]);
    expect(assessment.subrecipes[0].values.map((entry) => entry.signalVariableName)).not.toContain(
      'rEspiras',
    );
  });

  it('una condición sobre una variable oculta no se cumple (ocultación en cascada)', () => {
    const configs = withConfig('xPiramidal', {
      conditionGroups: [
        { conditions: [{ signalVariableName: 'iTipoBobinado', operator: 'EQUALS', value: 2 }] },
      ],
      valueWhenHidden: false,
    });
    const recipe = exampleRecipe();
    setValue(recipe, 'iTipoBobinado', 1);
    // Tipo B: xPiramidal se oculta y con ella el tramo, aunque guarde true y tipo B esté en la lista.
    const assessment = assessRecipeTree(recipe, resolved(configs));
    expect(assessment.isComplete).toBe(true);
    expect(
      assessment.ignoredValues
        .filter((entry) => entry.path[0] === 0)
        .map((entry) => entry.signalVariableName),
    ).toEqual(['rEspiras', 'xPiramidal', 'rPiramidalTramoTopeIzquierdo']);
  });

  it('un contador distinto del número de subrecetas deja la receta incompleta', () => {
    const recipe = exampleRecipe();
    setValue(recipe, 'iNumBobinados', 3);
    const assessment = assessRecipeTree(recipe, resolved());
    expect(assessment.staleValues).toEqual([
      {
        path: [],
        signalVariableName: 'iNumBobinados',
        value: 3,
        reason: 'SUBRECIPE_COUNT_MISMATCH',
        expected: 3,
        actual: 2,
      },
    ]);
    expect(assessment.isComplete).toBe(false);
  });

  it('un contador fuera de rango es un valor obsoleto, no un desajuste de subrecetas', () => {
    const assessment = assessRecipeTree(
      exampleRecipe(),
      resolved(withConfig('iNumBobinados', { max: 1 })),
    );
    expect(assessment.staleValues).toEqual([
      { path: [], signalVariableName: 'iNumBobinados', value: 2, reason: 'OUT_OF_RANGE' },
    ]);
    expect(assessment.subrecipes).toHaveLength(2);
  });

  it('si ya no hay bucle, las subrecetas se apartan sin dejar la receta incompleta', () => {
    const recipe: RecipeNode = {
      values: [
        { signalVariableName: 'sNombreReceta', value: 'x' },
        { signalVariableName: 'iNumBobinados', value: 1 },
      ],
      subrecipes: [
        {
          values: [{ signalVariableName: 'sNombreBobinado', value: 'Primario' }],
          subrecipes: [{ values: [{ signalVariableName: 'rEspiras', value: 3 }], subrecipes: [] }],
        },
      ],
    };
    const assessment = assessRecipeTree(recipe, flatResolved());
    expect(assessment.isComplete).toBe(true);
    expect(assessment.subrecipes).toEqual([]);
    expect(assessment.ignoredValues).toEqual([
      {
        path: [0],
        signalVariableName: 'sNombreBobinado',
        value: 'Primario',
        reason: 'NOT_EDITABLE',
      },
      { path: [0, 0], signalVariableName: 'rEspiras', value: 3, reason: 'NOT_EDITABLE' },
    ]);
  });

  it('un valor de una variable que ya no es editable se aparta como NOT_EDITABLE', () => {
    const recipe = exampleRecipe();
    recipe.values.push({ signalVariableName: 'rAceleracion', value: 10 });
    expect(assessRecipeTree(recipe, resolved()).ignoredValues).toEqual([
      { path: [], signalVariableName: 'rAceleracion', value: 10, reason: 'NOT_EDITABLE' },
    ]);
  });
});

describe('validateRecipeTree (spec 27, criterio backend 3)', () => {
  it('la receta del ejemplo es válida y se normaliza en el orden de la GVL', () => {
    const recipe = exampleRecipe();
    recipe.values.reverse();
    const { issues, normalized } = validateRecipeTree(recipe, resolved());
    expect(issues).toEqual([]);
    expect(normalized).toEqual(exampleRecipe());
  });

  it('los valores de variables ocultas por condición se descartan sin error', () => {
    const recipe = exampleRecipe();
    setValue(recipe, 'iTipoBobinado', 0);
    const { issues, normalized } = validateRecipeTree(recipe, resolved());
    expect(issues).toEqual([]);
    expect(normalized.subrecipes[1].values.map((entry) => entry.signalVariableName)).toEqual([
      'sNombreBobinado',
      'rPosicionInicial',
      'rTopeDerecho',
      'xPiramidal',
    ]);
  });

  it('una variable editable de otra dimensión es WRONG_DIMENSION; una fija, NOT_EDITABLE', () => {
    const recipe = exampleRecipe();
    recipe.values.push(
      { signalVariableName: 'sNombreBobinado', value: 'x' },
      { signalVariableName: 'rAceleracion', value: 1 },
      { signalVariableName: 'noExiste', value: 1 },
    );
    expect(validateRecipeTree(recipe, resolved()).issues).toEqual([
      { path: [], signalVariableName: 'sNombreBobinado', reason: 'WRONG_DIMENSION' },
      { path: [], signalVariableName: 'rAceleracion', reason: 'NOT_EDITABLE' },
      { path: [], signalVariableName: 'noExiste', reason: 'NOT_A_RECIPE_VARIABLE' },
    ]);
  });

  it('los errores de una subreceta llevan su ruta', () => {
    const recipe = exampleRecipe();
    withoutValue(recipe.subrecipes[1], 'rTopeDerecho');
    setValue(recipe.subrecipes[0], 'rEspiras', 20000);
    expect(validateRecipeTree(recipe, resolved()).issues).toEqual([
      { path: [0], signalVariableName: 'rEspiras', reason: 'OUT_OF_RANGE', min: 0, max: 10000 },
      { path: [1], signalVariableName: 'rTopeDerecho', reason: 'MISSING' },
    ]);
  });

  it('el número de subrecetas debe coincidir con el contador', () => {
    const recipe = exampleRecipe();
    recipe.subrecipes.pop();
    expect(validateRecipeTree(recipe, resolved()).issues).toEqual([
      {
        path: [],
        signalVariableName: 'iNumBobinados',
        reason: 'SUBRECIPE_COUNT_MISMATCH',
        expected: 2,
        actual: 1,
      },
    ]);
  });

  it('no puede haber subrecetas donde no hay bucle', () => {
    const recipe: RecipeNode = {
      values: [
        { signalVariableName: 'sNombreReceta', value: 'x' },
        { signalVariableName: 'iNumBobinados', value: 1 },
      ],
      subrecipes: [{ values: [], subrecipes: [] }],
    };
    expect(validateRecipeTree(recipe, flatResolved()).issues).toEqual([
      { path: [], reason: 'UNEXPECTED_SUBRECIPES' },
    ]);
  });

  it(`como mucho ${MAX_SUBRECIPES} subrecetas en total`, () => {
    const recipe = exampleRecipe();
    recipe.subrecipes = Array.from({ length: MAX_SUBRECIPES + 1 }, () => ({
      values: [],
      subrecipes: [],
    }));
    expect(validateRecipeTree(recipe, resolved()).issues).toEqual([
      { path: [], reason: 'TOO_MANY_SUBRECIPES' },
    ]);
  });

  it('countSubrecipes suma todos los niveles', () => {
    const leaf = { values: [], subrecipes: [] };
    expect(
      countSubrecipes({ values: [], subrecipes: [{ values: [], subrecipes: [leaf, leaf] }, leaf] }),
    ).toBe(4);
  });
});

describe('effectiveRecipeTree (spec 27, "Lo que llega a la receta activa")', () => {
  it('devuelve el árbol de la spec, con fijos, ocultos por condición y títulos', () => {
    const template = resolved();
    expect(effectiveRecipeTree(assessRecipeTree(exampleRecipe(), template), template)).toEqual({
      values: [
        { signalVariableName: 'sNombreReceta', value: 'Bobinado', source: 'RECIPE' },
        { signalVariableName: 'iTipoBobinado', value: 2, source: 'RECIPE' },
        { signalVariableName: 'iNumBobinados', value: 2, source: 'RECIPE' },
        { signalVariableName: 'xResetAcumular', value: true, source: 'RECIPE' },
        { signalVariableName: 'rAceleracion', value: 50, source: 'FIXED' },
      ],
      subrecipes: [
        {
          title: 'Bobinado 1 · Primario',
          values: [
            { signalVariableName: 'sNombreBobinado', value: 'Primario', source: 'RECIPE' },
            { signalVariableName: 'rEspiras', value: 3, source: 'RECIPE' },
            { signalVariableName: 'rPosicionInicial', value: 0, source: 'RECIPE' },
            { signalVariableName: 'rTopeDerecho', value: 10, source: 'RECIPE' },
            { signalVariableName: 'xPiramidal', value: true, source: 'RECIPE' },
            { signalVariableName: 'rPiramidalTramoTopeIzquierdo', value: 2.5, source: 'RECIPE' },
          ],
          subrecipes: [],
        },
        {
          title: 'Bobinado 2 · Secundario',
          values: [
            { signalVariableName: 'sNombreBobinado', value: 'Secundario', source: 'RECIPE' },
            { signalVariableName: 'rEspiras', value: 5, source: 'RECIPE' },
            { signalVariableName: 'rPosicionInicial', value: 1, source: 'RECIPE' },
            { signalVariableName: 'rTopeDerecho', value: 12, source: 'RECIPE' },
            { signalVariableName: 'xPiramidal', value: false, source: 'RECIPE' },
            { signalVariableName: 'rPiramidalTramoTopeIzquierdo', value: 0, source: 'WHEN_HIDDEN' },
          ],
          subrecipes: [],
        },
      ],
    });
  });

  it('sin valor en la variable de título, el título es el nombre y el número', () => {
    const recipe = exampleRecipe();
    setValue(recipe.subrecipes[1], 'sNombreBobinado', '  ');
    const template = resolved();
    const tree = effectiveRecipeTree(assessRecipeTree(recipe, template), template);
    expect(tree?.subrecipes.map((subrecipe) => subrecipe.title)).toEqual([
      'Bobinado 1 · Primario',
      'Bobinado 2',
    ]);
  });

  it('una variable fija visible oculta por su condición envía su valor cuando está oculta', () => {
    const configs = withConfig('xResetAcumular', {
      mode: 'FIXED_VISIBLE',
      fixedValue: true,
      conditionGroups: [
        { conditions: [{ signalVariableName: 'iTipoBobinado', operator: 'EQUALS', value: 0 }] },
      ],
      valueWhenHidden: false,
    });
    const template = resolved(configs);
    const recipe = exampleRecipe();
    withoutValue(recipe, 'xResetAcumular');
    const tree = effectiveRecipeTree(assessRecipeTree(recipe, template), template);
    expect(tree?.values).toContainEqual({
      signalVariableName: 'xResetAcumular',
      value: false,
      source: 'WHEN_HIDDEN',
    });
  });

  it('es null si la receta está incompleta o la receta base no es válida', () => {
    const recipe = exampleRecipe();
    withoutValue(recipe, 'sNombreReceta');
    const template = resolved();
    expect(effectiveRecipeTree(assessRecipeTree(recipe, template), template)).toBeNull();
    const invalid = { ...template, isValid: false };
    expect(effectiveRecipeTree(assessRecipeTree(exampleRecipe(), invalid), invalid)).toBeNull();
  });

  it('sin bucle no hay subrecetas', () => {
    const template = flatResolved();
    const recipe: RecipeNode = {
      values: [
        { signalVariableName: 'sNombreReceta', value: 'x' },
        { signalVariableName: 'iNumBobinados', value: 1 },
      ],
      subrecipes: [{ values: [], subrecipes: [] }],
    };
    expect(effectiveRecipeTree(assessRecipeTree(recipe, template), template)?.subrecipes).toEqual(
      [],
    );
  });
});

describe('computeTemplateImpact (spec 26, criterio backend 4; spec 27, criterio backend 6)', () => {
  const recipes = [
    { id: 'a', title: 'Bobina A', isActivated: true, ...exampleRecipe() },
    {
      id: 'b',
      title: 'Bobina B',
      isActivated: false,
      ...(() => {
        const recipe = exampleRecipe();
        setValue(recipe.subrecipes[0], 'rEspiras', 100);
        setValue(recipe.subrecipes[1], 'rEspiras', 200);
        return recipe;
      })(),
    },
    { id: 'c', title: 'Ya incompleta', isActivated: false, values: [], subrecipes: [] },
  ];

  it('cuenta las recetas completas que dejarían de estarlo, y la activa', () => {
    expect(
      computeTemplateImpact(recipes, resolved(), resolved(withConfig('rEspiras', { max: 4 }))),
    ).toEqual({
      recipesBecomingIncomplete: 2,
      activeRecipeBecomingIncomplete: { id: 'a', title: 'Bobina A' },
      examples: ['Bobina A', 'Bobina B'],
    });
  });

  it('bajar el máximo del bucle por debajo del número de bobinados deja la receta incompleta', () => {
    const impact = computeTemplateImpact(
      recipes,
      resolved(),
      resolved(withConfig('iNumBobinados', { max: 1 })),
    );
    expect(impact.recipesBecomingIncomplete).toBe(2);
  });

  it('una condición nueva que oculta una variable no deja ninguna receta incompleta', () => {
    const proposed = withConfig('rTopeDerecho', {
      conditionGroups: [
        { conditions: [{ signalVariableName: 'xPiramidal', operator: 'EQUALS', value: true }] },
      ],
      valueWhenHidden: 0,
    });
    expect(computeTemplateImpact(recipes, resolved(), resolved(proposed))).toEqual({
      recipesBecomingIncomplete: 0,
      activeRecipeBecomingIncomplete: null,
      examples: [],
    });
  });

  it('mover una variable a otra dimensión deja incompletas las recetas sin su valor allí', () => {
    const proposed = withConfig('xResetAcumular', { dimension: 2 });
    expect(
      computeTemplateImpact(recipes, resolved(), resolved(proposed)).recipesBecomingIncomplete,
    ).toBe(2);
  });
});
