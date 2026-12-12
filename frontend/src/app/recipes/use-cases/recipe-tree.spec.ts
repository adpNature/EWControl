import { RecipeVariable, RecipeVariableSet } from '../entities/recipe.model';
import {
  DraftNode,
  MAX_SUBRECIPES,
  RecipeFormModel,
  copyPrevious,
  countMismatch,
  countSubrecipes,
  createNode,
  draftFromRecipe,
  firstErrorPath,
  flattenTree,
  hasValues,
  issueKey,
  mapValueIssues,
  nodeAt,
  previewDraft,
  searchTree,
  setNodeValue,
  subtreeStatus,
  toFormModel,
  toRecipeNode,
  trimSubrecipes,
} from './recipe-tree';

/** Ejemplo de la spec 27: receta con bobinados, un desplegable y condiciones. */
function variable(
  signalVariableName: string,
  dataType: string,
  extra: Partial<RecipeVariable> = {},
): RecipeVariable {
  return {
    signalVariableName,
    dataType,
    comment: null,
    min: null,
    max: null,
    mode: 'EDITABLE',
    ...extra,
  };
}

const VARIABLES: RecipeVariable[] = [
  variable('sNombreReceta', 'String'),
  variable('iTipoBobinado', 'Int16', {
    options: [
      { value: 0, label: 'A' },
      { value: 1, label: 'B' },
      { value: 2, label: 'C' },
    ],
  }),
  variable('iNumBobinados', 'Int16', { min: 1, max: 10, repeatsDimension: true, defaultValue: 1 }),
  variable('sNombreBobinado', 'String', { dimension: 2 }),
  variable('rEspiras', 'Float', {
    dimension: 2,
    conditionGroups: [
      { conditions: [{ signalVariableName: 'iTipoBobinado', operator: 'EQUALS', value: 2 }] },
    ],
  }),
  variable('rTope', 'Float', { dimension: 2 }),
  variable('xPiramidal', 'Boolean', { dimension: 2 }),
  variable('rTramo', 'Float', {
    dimension: 2,
    conditionGroups: [
      { conditions: [{ signalVariableName: 'xPiramidal', operator: 'EQUALS', value: true }] },
    ],
  }),
  variable('rAceleracion', 'Float', { mode: 'FIXED_VISIBLE', fixedValue: 50 }),
];

const SET: RecipeVariableSet = {
  category: null,
  variables: VARIABLES,
  excludedCount: 0,
  dimensions: [
    { number: 1, name: null, titleVariable: null, repeatVariable: 'iNumBobinados' },
    { number: 2, name: 'Bobinado', titleVariable: 'sNombreBobinado', repeatVariable: null },
  ],
  layouts: [{ dimension: 1, rows: [] }],
};

function model(): RecipeFormModel {
  return toFormModel(SET);
}

function savedRecipe() {
  return {
    values: [
      { signalVariableName: 'sNombreReceta', value: 'Bobina' },
      { signalVariableName: 'iTipoBobinado', value: 2 },
      { signalVariableName: 'iNumBobinados', value: 2 },
    ],
    subrecipes: [
      {
        values: [
          { signalVariableName: 'sNombreBobinado', value: 'Primario' },
          { signalVariableName: 'rEspiras', value: 3 },
          { signalVariableName: 'rTope', value: 10 },
          { signalVariableName: 'xPiramidal', value: true },
          { signalVariableName: 'rTramo', value: 2.5 },
        ],
        subrecipes: [],
      },
      {
        values: [
          { signalVariableName: 'sNombreBobinado', value: 'Secundario' },
          { signalVariableName: 'rEspiras', value: 5 },
          { signalVariableName: 'rTope', value: 12 },
          { signalVariableName: 'xPiramidal', value: false },
        ],
        subrecipes: [],
      },
    ],
  };
}

describe('recipe-tree (docs/specs/27-dimensiones-subrecetas.md, "Formulario de recetas")', () => {
  it('sin dimensiones el modelo tiene solo la dimensión 1 y una receta sin subrecetas', () => {
    const flat = toFormModel({ category: null, variables: [VARIABLES[0]], excludedCount: 0 });
    expect(flat.dimensions).toEqual([
      { number: 1, name: null, titleVariable: null, repeatVariable: null },
    ]);
    const root = draftFromRecipe(flat, null);
    expect(root.subrecipes).toEqual([]);
    expect(toRecipeNode(flat, root)).toEqual({
      values: [{ signalVariableName: 'sNombreReceta', value: '' }],
      subrecipes: [],
    });
  });

  it('una receta nueva crea las subrecetas del valor por defecto del bucle', () => {
    const root = draftFromRecipe(model(), null);
    expect(root.values['iNumBobinados']).toBe(1);
    expect(root.subrecipes).toHaveLength(1);
    expect(root.subrecipes[0].values).toEqual({
      sNombreBobinado: '',
      rEspiras: null,
      rTope: null,
      xPiramidal: false,
      rTramo: null,
    });
  });

  it('la vista previa empieza con 2 subrecetas si el bucle lo admite', () => {
    const root = previewDraft(model());
    expect(root.values['iNumBobinados']).toBe(2);
    expect(root.subrecipes).toHaveLength(2);
  });

  it('la vista previa respeta el rango del bucle y los bucles fijos', () => {
    const narrow = toFormModel({
      ...SET,
      variables: VARIABLES.map((entry) =>
        entry.signalVariableName === 'iNumBobinados' ? { ...entry, max: 1 } : entry,
      ),
    });
    expect(previewDraft(narrow).subrecipes).toHaveLength(1);
    const fixed = toFormModel({
      ...SET,
      variables: VARIABLES.map((entry) =>
        entry.signalVariableName === 'iNumBobinados'
          ? { ...entry, mode: 'FIXED_VISIBLE' as const, fixedValue: 3 }
          : entry,
      ),
    });
    expect(previewDraft(fixed).subrecipes).toHaveLength(3);
  });

  it('carga una receta guardada y pone títulos con la variable de título', () => {
    const states = flattenTree(model(), draftFromRecipe(model(), savedRecipe()));
    expect(states.map((state) => [state.path, state.title])).toEqual([
      [[], ''],
      [[0], 'Bobinado 1 · Primario'],
      [[1], 'Bobinado 2 · Secundario'],
    ]);
    expect(states.every((state) => Object.values(state.errors).every((e) => e === null))).toBe(
      true,
    );
  });

  it('las condiciones miran la subreceta y sus antecesoras, no las hermanas', () => {
    const states = flattenTree(model(), draftFromRecipe(model(), savedRecipe()));
    expect(states[1].evaluation.visible.has('rTramo')).toBe(true);
    expect(states[2].evaluation.visible.has('rTramo')).toBe(false);
    expect(states[2].errors).not.toHaveProperty('rTramo');
  });

  it('cambiar un valor del que dependen condiciones oculta variables en las subrecetas', () => {
    const root = setNodeValue(
      model(),
      draftFromRecipe(model(), savedRecipe()),
      [],
      'iTipoBobinado',
      0,
    );
    const states = flattenTree(model(), root);
    expect(states[1].evaluation.visible.has('rEspiras')).toBe(false);
    // Lo escrito se conserva mientras no se guarde, pero no se envía.
    expect(root.subrecipes[0].values['rEspiras']).toBe(3);
    expect(
      toRecipeNode(model(), root).subrecipes[0].values.map((v) => v.signalVariableName),
    ).toEqual(['sNombreBobinado', 'rTope', 'xPiramidal', 'rTramo']);
  });

  it('el cuerpo de la petición lleva solo editables visibles y subrecetas donde hay bucle', () => {
    expect(toRecipeNode(model(), draftFromRecipe(model(), savedRecipe()))).toEqual(savedRecipe());
  });

  it('subir el bucle crea subrecetas; bajarlo no quita nada hasta confirmarlo', () => {
    const root = draftFromRecipe(model(), savedRecipe());
    const raised = setNodeValue(model(), root, [], 'iNumBobinados', 4);
    expect(raised.subrecipes).toHaveLength(4);
    expect(raised.subrecipes[0]).toBe(root.subrecipes[0]);
    const lowered = setNodeValue(model(), raised, [], 'iNumBobinados', 1);
    expect(lowered.subrecipes).toHaveLength(4);
    const states = flattenTree(model(), lowered);
    expect(countMismatch(states[0])).toEqual({ expected: 1, actual: 4 });
    expect(trimSubrecipes(lowered, [], 1).subrecipes).toHaveLength(1);
  });

  it('un valor del bucle no válido no crea ni quita subrecetas', () => {
    const root = draftFromRecipe(model(), savedRecipe());
    const invalid = setNodeValue(model(), root, [], 'iNumBobinados', 99);
    expect(invalid.subrecipes).toHaveLength(2);
    expect(countMismatch(flattenTree(model(), invalid)[0])).toBeNull();
  });

  it('nunca crea más subrecetas que el límite total', () => {
    const deep: RecipeVariableSet = {
      ...SET,
      variables: [
        variable('iA', 'Int16', { min: 1, max: 50, repeatsDimension: true, defaultValue: 50 }),
        variable('iB', 'Int16', {
          dimension: 2,
          min: 1,
          max: 50,
          repeatsDimension: true,
          defaultValue: 50,
        }),
        variable('rC', 'Float', { dimension: 3 }),
      ],
      dimensions: [
        { number: 1, name: null, titleVariable: null, repeatVariable: 'iA' },
        { number: 2, name: 'B', titleVariable: null, repeatVariable: 'iB' },
        { number: 3, name: 'C', titleVariable: null, repeatVariable: null },
      ],
    };
    expect(countSubrecipes(createNode(toFormModel(deep), 1))).toBe(MAX_SUBRECIPES);
  });

  it('«Copiar de la anterior» copia valores y subrecetas en una subreceta nueva', () => {
    const root = draftFromRecipe(model(), savedRecipe());
    const copied = copyPrevious(root, [1]);
    expect(copied.subrecipes[1].values).toEqual(root.subrecipes[0].values);
    expect(copied.subrecipes[1].uid).toBe(root.subrecipes[1].uid);
    expect(copyPrevious(root, [0])).toBe(root);
    expect(copyPrevious(root, [])).toBe(root);
    expect(nodeAt(root, [5])).toBeUndefined();
  });

  it('estado de cada subreceta para el paginador', () => {
    const root = draftFromRecipe(model(), savedRecipe());
    const withEmpty = setNodeValue(model(), root, [], 'iNumBobinados', 3);
    const states = flattenTree(model(), withEmpty);
    expect(subtreeStatus(states, [0], {})).toBe('complete');
    expect(subtreeStatus(states, [2], {})).toBe('empty');
    const typed = setNodeValue(model(), withEmpty, [2], 'sNombreBobinado', 'Exterior');
    expect(subtreeStatus(flattenTree(model(), typed), [2], {})).toBe('errors');
    expect(subtreeStatus(states, [0], { [issueKey([0], 'rTope')]: 'x' })).toBe('errors');
  });

  it('localiza el primer error, del cliente o del Backend', () => {
    const root = draftFromRecipe(model(), savedRecipe());
    const states = flattenTree(model(), root);
    expect(firstErrorPath(states, {})).toBeNull();
    expect(firstErrorPath(states, { [issueKey([1], 'rTope')]: 'x' })).toEqual([1]);
    const broken = setNodeValue(model(), root, [0], 'rTope', null);
    expect(firstErrorPath(flattenTree(model(), broken), {})).toEqual([0]);
  });

  it('traduce los problemas del Backend por ruta y variable', () => {
    expect(
      mapValueIssues([
        { path: [1], signalVariableName: 'rTope', reason: 'MISSING' },
        {
          path: [],
          signalVariableName: 'iNumBobinados',
          reason: 'SUBRECIPE_COUNT_MISMATCH',
          expected: 3,
          actual: 2,
        },
        { path: [0], reason: 'UNEXPECTED_SUBRECIPES' },
        { path: [], reason: 'TOO_MANY_SUBRECIPES' },
        { signalVariableName: 'sNombreBobinado', reason: 'WRONG_DIMENSION' },
      ]),
    ).toEqual({
      ['1|rTope']: 'Obligatorio.',
      ['|iNumBobinados']: 'Este valor pide 3 y hay 2.',
      ['0|']: 'Esta parte de la receta no admite subrecetas.',
      ['|']: `Una receta admite como mucho ${MAX_SUBRECIPES} subrecetas en total.`,
      ['|sNombreBobinado']: 'Esta variable pertenece a otro nivel de la receta.',
    });
  });

  it('busca variables visibles con la subreceta a la que pertenecen', () => {
    const states = flattenTree(model(), draftFromRecipe(model(), savedRecipe()));
    const found = searchTree(model(), states, 'tope', (v) => v.signalVariableName === 'rTope');
    expect(found.map((entry) => entry.breadcrumb)).toEqual([
      'Bobinado 1 · Primario',
      'Bobinado 2 · Secundario',
    ]);
    expect(searchTree(model(), states, '', () => true)).toEqual([]);
  });

  it('hasValues detecta si una subreceta tiene algo escrito', () => {
    const empty: DraftNode = { uid: 'x', values: { a: null, b: '', c: false }, subrecipes: [] };
    expect(hasValues(empty)).toBe(false);
    expect(hasValues({ ...empty, subrecipes: [{ ...empty, values: { a: 1 } }] })).toBe(true);
  });
});
