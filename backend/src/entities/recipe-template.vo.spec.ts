import { describe, expect, it } from 'vitest';
import {
  EXAMPLE_VARIABLES,
  exampleConfigs,
  exampleTemplate,
  layoutRow,
  layoutVariable,
  recipeVariable,
  templateConfig,
} from '../../test/support/recipe-example';
import {
  blankVariableConfig,
  buildRecipeForm,
  conditionCandidates,
  defaultTemplateContent,
  effectiveRules,
  inspectVariableConfig,
  type RecipeLayout,
  type RecipeTemplateContent,
  type RecipeVariableConfig,
  resolveRecipeTemplate,
  suggestFromComment,
  validateLayout,
  validateTemplateContent,
} from './recipe-template.vo';
import type { RecipeVariable } from './recipe.vo';

function variable(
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

const ESPIRAS = variable('rEspiras', 'Float', { min: 0, max: 10000 });
const SENTIDO = variable('xSentidoCabezal', 'Boolean');
const MODO = variable('iModo', 'Int16');
const NOMBRE = variable('sNombre', 'String');
const VARIABLES = [ESPIRAS, SENTIDO, MODO, NOMBRE];

function config(
  name: string,
  mode: RecipeVariableConfig['mode'],
  extra: Partial<RecipeVariableConfig> = {},
): RecipeVariableConfig {
  return { ...blankVariableConfig(name, mode), ...extra };
}

function row(...items: RecipeLayout['rows'][number]['items']) {
  return { items };
}

function v(name: string, span = 4) {
  return { type: 'VARIABLE' as const, span, signalVariableName: name };
}

describe('defaultTemplateContent (spec 26, "Receta base por defecto")', () => {
  it('todas editables y en filas de tres al 33 % en el orden de la GVL', () => {
    const content = defaultTemplateContent(VARIABLES);
    expect(content.variables.map((entry) => entry.mode)).toEqual([
      'EDITABLE',
      'EDITABLE',
      'EDITABLE',
      'EDITABLE',
    ]);
    expect(content.dimensions).toEqual([]);
    expect(content.layouts).toHaveLength(1);
    expect(content.layouts[0].dimension).toBe(1);
    expect(content.layouts[0].rows).toEqual([
      row(v('rEspiras'), v('xSentidoCabezal'), v('iModo')),
      row(v('sNombre')),
    ]);
  });
});

describe('effectiveRules (spec 26, "Reglas efectivas")', () => {
  it('el rango de la receta base sustituye al del mapeo', () => {
    const rules = effectiveRules(ESPIRAS, config('rEspiras', 'EDITABLE', { min: 10, max: 500 }));
    expect(rules).toMatchObject({ min: 10, max: 500 });
  });

  it('sin rango propio usa el del mapeo, y en una variable fija nunca el propio', () => {
    expect(effectiveRules(ESPIRAS, config('rEspiras', 'EDITABLE'))).toMatchObject({
      min: 0,
      max: 10000,
    });
    expect(
      effectiveRules(ESPIRAS, config('rEspiras', 'FIXED_HIDDEN', { min: 10, fixedValue: 5 })),
    ).toMatchObject({ min: 0, max: 10000 });
  });

  it('las opciones aplican en editables y fijas visibles', () => {
    const options = [
      { value: 0, label: 'A' },
      { value: 1, label: 'B' },
    ];
    expect(effectiveRules(MODO, config('iModo', 'FIXED_VISIBLE', { options })).options).toEqual(
      options,
    );
  });
});

describe('inspectVariableConfig (spec 26, criterio backend 2)', () => {
  it('una configuración correcta no tiene problemas', () => {
    const entry = config('rEspiras', 'EDITABLE', {
      label: 'Espiras',
      unit: 'vueltas',
      decimals: 1,
      min: 1,
      max: 500,
      defaultValue: 100.5,
    });
    expect(inspectVariableConfig(entry, ESPIRAS).issues).toEqual([]);
  });

  it('rechaza campos que no aplican al tipo o al modo', () => {
    const entry = config('xSentidoCabezal', 'FIXED_HIDDEN', {
      label: 'Sentido',
      unit: 'mm',
      fixedValue: true,
    });
    expect(inspectVariableConfig(entry, SENTIDO).issues).toEqual([
      { signalVariableName: 'xSentidoCabezal', field: 'label', reason: 'NOT_APPLICABLE' },
      { signalVariableName: 'xSentidoCabezal', field: 'unit', reason: 'NOT_APPLICABLE' },
    ]);
  });

  it('exige valor fijo en los modos fijos', () => {
    expect(inspectVariableConfig(config('iModo', 'FIXED_VISIBLE'), MODO).issues).toEqual([
      { signalVariableName: 'iModo', field: 'fixedValue', reason: 'FIXED_VALUE_REQUIRED' },
    ]);
  });

  it('el rango no puede salirse del tipo ni del mapeo, ni tener min > max', () => {
    expect(
      inspectVariableConfig(config('iModo', 'EDITABLE', { min: -40000 }), MODO).issues,
    ).toEqual([
      {
        signalVariableName: 'iModo',
        field: 'min',
        reason: 'INVALID_RANGE',
        rangeReason: 'OUT_OF_TYPE_RANGE',
        min: -32768,
        max: 32767,
      },
    ]);
    expect(
      inspectVariableConfig(config('rEspiras', 'EDITABLE', { max: 20000 }), ESPIRAS).issues,
    ).toEqual([
      {
        signalVariableName: 'rEspiras',
        field: 'max',
        reason: 'INVALID_RANGE',
        rangeReason: 'OUT_OF_MAPPING_RANGE',
        min: 0,
        max: 10000,
      },
    ]);
    expect(
      inspectVariableConfig(config('rEspiras', 'EDITABLE', { min: 50, max: 10 }), ESPIRAS).issues,
    ).toEqual([
      {
        signalVariableName: 'rEspiras',
        field: 'max',
        reason: 'INVALID_RANGE',
        rangeReason: 'MIN_GREATER_THAN_MAX',
      },
    ]);
  });

  it('un Double sin límite de tipo admite cualquier rango finito', () => {
    const real = variable('dLargo', 'Double');
    expect(
      inspectVariableConfig(config('dLargo', 'EDITABLE', { min: -1e300, max: 1e300 }), real).issues,
    ).toEqual([]);
  });

  it('valida longitud y decimales', () => {
    expect(
      inspectVariableConfig(config('sNombre', 'EDITABLE', { minLength: 10, maxLength: 5 }), NOMBRE)
        .issues,
    ).toEqual([{ signalVariableName: 'sNombre', field: 'maxLength', reason: 'INVALID_LENGTH' }]);
    expect(
      inspectVariableConfig(config('sNombre', 'EDITABLE', { minLength: 300 }), NOMBRE).issues,
    ).toEqual([{ signalVariableName: 'sNombre', field: 'minLength', reason: 'INVALID_LENGTH' }]);
    expect(
      inspectVariableConfig(config('rEspiras', 'EDITABLE', { decimals: 9 }), ESPIRAS).issues,
    ).toEqual([{ signalVariableName: 'rEspiras', field: 'decimals', reason: 'INVALID_DECIMALS' }]);
  });

  it('valida las opciones: mínimo dos, sin repetir y dentro del rango', () => {
    const invalid = [
      [{ value: 1, label: 'Solo' }],
      [
        { value: 1, label: 'A' },
        { value: 1, label: 'B' },
      ],
      [
        { value: 0, label: 'A' },
        { value: 40000, label: 'B' },
      ],
      [
        { value: 0, label: 'A' },
        { value: 1, label: ' ' },
      ],
    ];
    for (const options of invalid) {
      expect(inspectVariableConfig(config('iModo', 'EDITABLE', { options }), MODO).issues).toEqual([
        { signalVariableName: 'iModo', field: 'options', reason: 'INVALID_OPTIONS' },
      ]);
    }
  });

  it('valida valores por defecto y fijos con las reglas efectivas', () => {
    const options = [
      { value: 0, label: 'Continuar' },
      { value: 1, label: 'Parar' },
    ];
    expect(
      inspectVariableConfig(config('iModo', 'EDITABLE', { options, defaultValue: 2 }), MODO).issues,
    ).toEqual([
      {
        signalVariableName: 'iModo',
        field: 'defaultValue',
        reason: 'INVALID_DEFAULT_VALUE',
        valueReason: 'NOT_AN_OPTION',
      },
    ]);
    expect(
      inspectVariableConfig(config('rEspiras', 'FIXED_HIDDEN', { fixedValue: 20000 }), ESPIRAS)
        .issues,
    ).toEqual([
      {
        signalVariableName: 'rEspiras',
        field: 'fixedValue',
        reason: 'INVALID_FIXED_VALUE',
        valueReason: 'OUT_OF_RANGE',
      },
    ]);
  });

  it('el saneado quita lo que falla salvo el valor fijo', () => {
    const { sanitized } = inspectVariableConfig(
      config('iModo', 'FIXED_VISIBLE', { unit: 'mm', label: 'Modo', fixedValue: 3.5 }),
      MODO,
    );
    expect(sanitized).toMatchObject({ unit: 'mm', label: 'Modo', fixedValue: 3.5 });
    const { sanitized: dropped } = inspectVariableConfig(
      config('rEspiras', 'EDITABLE', { max: 20000, defaultValue: 15000 }),
      ESPIRAS,
    );
    expect(dropped).toMatchObject({ max: null, defaultValue: null });
  });
});

describe('validateLayout (spec 26, "Disposición")', () => {
  it('una disposición correcta no tiene problemas', () => {
    const layout = {
      rows: [
        row({ type: 'TITLE', span: 12, text: 'Bobinado' }),
        row(v('rEspiras', 6), { type: 'SPACER', span: 6 }),
        row(v('iModo', 3), { type: 'TEXT', span: 9, text: 'Ayuda' }),
      ],
    };
    expect(validateLayout(layout, ['rEspiras', 'iModo'])).toEqual([]);
  });

  it('detecta filas vacías, demasiado anchas, anchos no permitidos y textos', () => {
    const layout: RecipeLayout = {
      rows: [
        row(),
        row(v('rEspiras', 8), v('iModo', 6)),
        row({ type: 'TITLE', span: 5, text: ' ' }),
        row({ type: 'TITLE', span: 12, text: 'x'.repeat(81) }),
      ],
    };
    expect(validateLayout(layout, ['rEspiras', 'iModo'])).toEqual([
      { row: 0, reason: 'EMPTY_ROW' },
      { row: 1, reason: 'ROW_TOO_WIDE' },
      { row: 2, item: 0, reason: 'INVALID_SPAN' },
      { row: 2, item: 0, reason: 'TEXT_REQUIRED' },
      { row: 3, item: 0, reason: 'TEXT_TOO_LONG' },
    ]);
  });

  it('cada variable visible exactamente una vez, y ninguna oculta', () => {
    const layout = { rows: [row(v('rEspiras'), v('rEspiras'), v('xSentidoCabezal'))] };
    expect(validateLayout(layout, ['rEspiras', 'iModo'])).toEqual([
      { row: 0, item: 1, signalVariableName: 'rEspiras', reason: 'VARIABLE_REPEATED' },
      { row: 0, item: 2, signalVariableName: 'xSentidoCabezal', reason: 'VARIABLE_NOT_VISIBLE' },
      { signalVariableName: 'iModo', reason: 'VARIABLE_NOT_PLACED' },
    ]);
  });

  it('no admite más de 200 filas', () => {
    const rows = Array.from({ length: 201 }, () => row({ type: 'SPACER', span: 3 }));
    expect(validateLayout({ rows }, [])).toContainEqual({ reason: 'TOO_MANY_ROWS' });
  });
});

describe('validateTemplateContent (spec 26, criterio backend 2)', () => {
  const valid: RecipeTemplateContent = {
    variables: [
      config('rEspiras', 'EDITABLE'),
      config('xSentidoCabezal', 'FIXED_HIDDEN', { fixedValue: true }),
      config('iModo', 'HIDDEN'),
      config('sNombre', 'FIXED_VISIBLE', { fixedValue: 'Bobina' }),
    ],
    dimensions: [],
    layouts: [{ dimension: 1, rows: [row(v('rEspiras', 6), v('sNombre', 6))] }],
  };

  it('una receta base correcta no tiene problemas', () => {
    expect(validateTemplateContent(valid, VARIABLES)).toEqual([]);
  });

  it('exige una configuración por variable de receta, sin repetidas ni ajenas', () => {
    const content: RecipeTemplateContent = {
      variables: [
        config('rEspiras', 'HIDDEN'),
        config('rEspiras', 'HIDDEN'),
        config('xOtra', 'HIDDEN'),
        config('xSentidoCabezal', 'HIDDEN'),
        config('iModo', 'HIDDEN'),
      ],
      dimensions: [],
      layouts: [{ dimension: 1, rows: [] }],
    };
    expect(validateTemplateContent(content, VARIABLES)).toEqual([
      { signalVariableName: 'rEspiras', reason: 'DUPLICATED' },
      { signalVariableName: 'xOtra', reason: 'NOT_A_RECIPE_VARIABLE' },
      { signalVariableName: 'sNombre', reason: 'MISSING' },
    ]);
  });

  it('junta los problemas de variables y de disposición', () => {
    const content = { ...valid, layouts: [{ dimension: 1, rows: [row(v('rEspiras', 6))] }] };
    expect(validateTemplateContent(content, VARIABLES)).toEqual([
      { dimension: 1, signalVariableName: 'sNombre', reason: 'VARIABLE_NOT_PLACED' },
    ]);
  });
});

function editableRules(resolved: ReturnType<typeof resolveRecipeTemplate>) {
  return resolved.variables
    .filter((entry) => entry.config.mode === 'EDITABLE')
    .map((entry) => entry.rules);
}

function namesWithMode(
  resolved: ReturnType<typeof resolveRecipeTemplate>,
  modes: RecipeVariableConfig['mode'][],
) {
  return resolved.configs
    .filter((entry) => modes.includes(entry.mode))
    .map((entry) => entry.signalVariableName);
}

describe('resolveRecipeTemplate (spec 26)', () => {
  it('sin receta base guardada usa la por defecto: todo editable', () => {
    const resolved = resolveRecipeTemplate(null, VARIABLES);
    expect(resolved.isDefault).toBe(true);
    expect(editableRules(resolved).map((rule) => rule.signalVariableName)).toEqual([
      'rEspiras',
      'xSentidoCabezal',
      'iModo',
      'sNombre',
    ]);
    expect(resolved.isValid).toBe(true);
    expect(resolved.dimensions.map((dimension) => dimension.number)).toEqual([1]);
  });

  it('separa editables, valores fijos y ocultas', () => {
    const resolved = resolveRecipeTemplate(
      {
        variables: [
          config('rEspiras', 'EDITABLE', { max: 500 }),
          config('xSentidoCabezal', 'FIXED_HIDDEN', { fixedValue: true }),
          config('iModo', 'HIDDEN'),
          config('sNombre', 'FIXED_VISIBLE', { fixedValue: 'Bobina' }),
        ],
        layout: { rows: [row(v('rEspiras', 6), v('sNombre', 6))] },
      },
      VARIABLES,
    );
    expect(resolved.isDefault).toBe(false);
    expect(editableRules(resolved)).toEqual([
      { ...ESPIRAS, max: 500, decimals: null, minLength: null, maxLength: null, options: null },
    ]);
    expect(namesWithMode(resolved, ['FIXED_HIDDEN', 'HIDDEN', 'FIXED_VISIBLE'])).toEqual([
      'xSentidoCabezal',
      'iModo',
      'sNombre',
    ]);
    expect(resolved.layouts).toEqual([
      { dimension: 1, rows: [row(v('rEspiras', 6), v('sNombre', 6))] },
    ]);
  });

  it('las variables nuevas cuentan como ocultas y las eliminadas se señalan', () => {
    const resolved = resolveRecipeTemplate(
      {
        variables: [config('rEspiras', 'EDITABLE'), config('xBorrada', 'EDITABLE')],
        layout: { rows: [row(v('rEspiras'), v('xBorrada'))] },
      },
      [ESPIRAS, SENTIDO],
    );
    expect(resolved.unconfiguredVariables).toEqual(['xSentidoCabezal']);
    expect(resolved.configs[1]).toMatchObject({
      signalVariableName: 'xSentidoCabezal',
      mode: 'HIDDEN',
    });
    expect(resolved.removedVariables).toEqual(['xBorrada']);
    expect(resolved.dimensions[0].layout.rows).toEqual([row(v('rEspiras'))]);
  });

  it('ignora la configuración que ya no vale e invalida la receta base si falla un valor fijo', () => {
    const resolved = resolveRecipeTemplate(
      {
        variables: [
          config('rEspiras', 'EDITABLE', { max: 20000 }),
          config('iModo', 'FIXED_HIDDEN', { fixedValue: 2.5 }),
        ],
        layout: { rows: [row(v('rEspiras'))] },
      },
      [ESPIRAS, MODO],
    );
    expect(editableRules(resolved)[0]).toMatchObject({ max: 10000 });
    expect(resolved.staleConfig).toEqual([
      {
        signalVariableName: 'rEspiras',
        field: 'max',
        reason: 'INVALID_RANGE',
        rangeReason: 'OUT_OF_MAPPING_RANGE',
      },
      {
        signalVariableName: 'iModo',
        field: 'fixedValue',
        reason: 'INVALID_FIXED_VALUE',
        valueReason: 'TYPE_MISMATCH',
      },
    ]);
    expect(resolved.isValid).toBe(false);
  });

  it('coloca al final las variables visibles que falten y quita filas que solo tienen huecos', () => {
    const resolved = resolveRecipeTemplate(
      {
        variables: [config('rEspiras', 'EDITABLE'), config('iModo', 'EDITABLE')],
        layout: { rows: [row(v('rEspiras')), row({ type: 'SPACER', span: 3 })] },
      },
      [ESPIRAS, MODO],
    );
    expect(resolved.layouts[0].rows).toEqual([row(v('rEspiras')), row(v('iModo'))]);
  });
});

describe('suggestFromComment (spec 26)', () => {
  it('propone textos para un Boolean con 0 y 1', () => {
    expect(suggestFromComment('2 opciones: 0 - Horario / 1 - Antihorario', 'Boolean')).toEqual({
      options: null,
      booleanLabels: { falseLabel: 'Horario', trueLabel: 'Antihorario' },
    });
  });

  it('propone opciones para un entero, con o sin tilde y con espacios irregulares', () => {
    expect(suggestFromComment('3 Opción:0-Continuar /1 -  Parar/ 2 - Reiniciar ', 'Int16')).toEqual(
      {
        options: [
          { value: 0, label: 'Continuar' },
          { value: 1, label: 'Parar' },
          { value: 2, label: 'Reiniciar' },
        ],
        booleanLabels: null,
      },
    );
  });

  it('no propone nada si el comentario no sigue el patrón', () => {
    const none = { options: null, booleanLabels: null };
    expect(suggestFromComment(null, 'Int16')).toEqual(none);
    expect(suggestFromComment('Número de espiras', 'Int16')).toEqual(none);
    expect(suggestFromComment('opciones: 0 - A / texto suelto', 'Int16')).toEqual(none);
    expect(suggestFromComment('opciones: 0 - A', 'Int16')).toEqual(none);
    expect(suggestFromComment('opciones: 0 - A / 0 - B', 'Int16')).toEqual(none);
    expect(suggestFromComment('opciones: 0 - A / 1 - B', 'Float')).toEqual(none);
    expect(suggestFromComment('opciones: 0 - A / 300 - B', 'Byte')).toEqual(none);
    expect(suggestFromComment('opciones: 0 - A / 1 - B / 2 - C', 'Boolean')).toEqual(none);
  });
});

/** El ejemplo de referencia de la spec 27 con una variable cambiada. */
function exampleWith(name: string, extra: Partial<RecipeVariableConfig>): RecipeTemplateContent {
  return exampleTemplate(
    exampleConfigs().map((entry) =>
      entry.signalVariableName === name ? { ...entry, ...extra } : entry,
    ),
  );
}

const ONE_CONDITION = [
  { conditions: [{ signalVariableName: 'xPiramidal', operator: 'EQUALS' as const, value: true }] },
];

describe('validateTemplateContent: dimensiones y bucles (spec 27, criterio backend 1)', () => {
  it('el ejemplo de referencia no tiene problemas', () => {
    expect(validateTemplateContent(exampleTemplate(), EXAMPLE_VARIABLES)).toEqual([]);
  });

  it('la dimensión va de 1 a 4', () => {
    const issues = validateTemplateContent(
      exampleWith('xResetAcumular', { dimension: 5 }),
      EXAMPLE_VARIABLES,
    );
    expect(issues).toContainEqual({
      signalVariableName: 'xResetAcumular',
      field: 'dimension',
      reason: 'INVALID_DIMENSION',
    });
  });

  it.each([
    ['NOT_AN_INTEGER', 'rTopeDerecho', { dimension: 1 }],
    [
      'INVALID_MODE',
      'iTipoBobinado',
      { mode: 'FIXED_HIDDEN' as const, fixedValue: 1, options: null },
    ],
    ['HAS_CONDITIONS', 'iTipoBobinado', { conditionGroups: ONE_CONDITION, valueWhenHidden: 0 }],
    ['RANGE_REQUIRED', 'iTipoBobinado', { options: null }],
    ['OUT_OF_REPEAT_RANGE', 'iTipoBobinado', { options: null, min: 0, max: 10 }],
    ['NO_NEXT_DIMENSION', 'iTipoBobinado', { dimension: 4, min: 1, max: 3, options: null }],
  ])(
    'una variable de bucle no válida da INVALID_REPEAT_VARIABLE con %s',
    (repeatReason, name, extra) => {
      const content = exampleWith(name, { ...extra, repeatsDimension: true });
      expect(validateTemplateContent(content, EXAMPLE_VARIABLES)).toContainEqual({
        signalVariableName: name,
        field: 'repeatsDimension',
        reason: 'INVALID_REPEAT_VARIABLE',
        repeatReason,
      });
    },
  );

  it('una variable de bucle fija visible debe valer entre 1 y 50', () => {
    const fixed = (fixedValue: number) =>
      exampleWith('iNumBobinados', { mode: 'FIXED_VISIBLE', fixedValue, min: null, max: null });
    expect(validateTemplateContent(fixed(3), EXAMPLE_VARIABLES)).toEqual([]);
    expect(validateTemplateContent(fixed(60), EXAMPLE_VARIABLES)).toContainEqual(
      expect.objectContaining({ repeatReason: 'OUT_OF_REPEAT_RANGE' }),
    );
  });

  it('como mucho una variable de bucle por dimensión', () => {
    const content = exampleWith('iTipoBobinado', {
      min: 1,
      max: 2,
      options: [
        { value: 1, label: 'B' },
        { value: 2, label: 'C' },
      ],
      repeatsDimension: true,
    });
    expect(validateTemplateContent(content, EXAMPLE_VARIABLES)).toEqual([
      {
        signalVariableName: 'iNumBobinados',
        field: 'repeatsDimension',
        reason: 'DUPLICATED_REPEAT_VARIABLE',
      },
    ]);
  });

  it('las dimensiones son consecutivas: sin bucle en la anterior hay un hueco', () => {
    const content = exampleWith('iNumBobinados', { repeatsDimension: false });
    const issues = validateTemplateContent(content, EXAMPLE_VARIABLES);
    expect(issues).toContainEqual({
      signalVariableName: 'sNombreBobinado',
      field: 'dimension',
      reason: 'DIMENSION_GAP',
    });
    expect(
      issues.filter((issue) => 'reason' in issue && issue.reason === 'DIMENSION_GAP'),
    ).toHaveLength(6);
  });

  it('una variable fija oculta también cuenta para el hueco; una oculta no', () => {
    const base = exampleConfigs().map((entry) =>
      entry.dimension === 2
        ? { ...entry, mode: 'HIDDEN' as const, conditionGroups: null, valueWhenHidden: null }
        : entry,
    );
    const withHiddenOnly: RecipeTemplateContent = {
      ...exampleTemplate(
        base.map((entry) =>
          entry.repeatsDimension ? { ...entry, repeatsDimension: false } : entry,
        ),
      ),
      dimensions: [],
      layouts: [exampleTemplate().layouts[0]],
    };
    expect(validateTemplateContent(withHiddenOnly, EXAMPLE_VARIABLES)).toEqual([]);
  });

  it('un bucle sin variables visibles en la dimensión siguiente da EMPTY_DIMENSION', () => {
    const configs = exampleConfigs().map((entry) =>
      entry.dimension === 2
        ? {
            ...entry,
            mode: 'FIXED_HIDDEN' as const,
            fixedValue: entry.signalVariableName.startsWith('x')
              ? true
              : entry.signalVariableName.startsWith('s')
                ? 'x'
                : 1,
            conditionGroups: null,
            valueWhenHidden: null,
          }
        : entry,
    );
    const content = { ...exampleTemplate(configs), layouts: [exampleTemplate().layouts[0]] };
    expect(validateTemplateContent(content, EXAMPLE_VARIABLES)).toEqual([
      { signalVariableName: 'iNumBobinados', field: 'repeatsDimension', reason: 'EMPTY_DIMENSION' },
      { dimension: 2, reason: 'INVALID_TITLE_VARIABLE' },
    ]);
  });

  it('cada dimensión repetida necesita un nombre de hasta 40 caracteres y una variable de título válida', () => {
    const issuesWith = (dimensions: RecipeTemplateContent['dimensions']) =>
      validateTemplateContent({ ...exampleTemplate(), dimensions }, EXAMPLE_VARIABLES);
    expect(issuesWith([])).toEqual([{ dimension: 2, reason: 'DIMENSION_NAME_REQUIRED' }]);
    expect(issuesWith([{ number: 2, name: '  ', titleVariable: null }])).toEqual([
      { dimension: 2, reason: 'DIMENSION_NAME_REQUIRED' },
    ]);
    expect(issuesWith([{ number: 2, name: 'x'.repeat(41), titleVariable: null }])).toEqual([
      { dimension: 2, reason: 'DIMENSION_NAME_TOO_LONG' },
    ]);
    for (const titleVariable of ['sNombreReceta', 'rEspiras', 'xNoExiste']) {
      expect(issuesWith([{ number: 2, name: 'Bobinado', titleVariable }])).toEqual([
        { dimension: 2, reason: 'INVALID_TITLE_VARIABLE' },
      ]);
    }
    expect(
      issuesWith([
        { number: 2, name: 'Bobinado', titleVariable: null },
        { number: 2, name: 'Otra', titleVariable: null },
        { number: 3, name: 'Capa', titleVariable: null },
        { number: 1, name: 'Receta', titleVariable: null },
      ]),
    ).toEqual([
      { dimension: 2, reason: 'DUPLICATED_DIMENSION' },
      { dimension: 3, reason: 'UNUSED_DIMENSION' },
      { dimension: 1, reason: 'UNUSED_DIMENSION' },
    ]);
  });
});

describe('validateTemplateContent: condiciones (spec 27, "Condiciones")', () => {
  it.each([
    [
      'UNKNOWN_VARIABLE',
      { signalVariableName: 'xNoExiste', operator: 'EQUALS' as const, value: true },
    ],
    ['SELF_REFERENCE', { signalVariableName: 'rEspiras', operator: 'GT' as const, value: 1 }],
    [
      'REFERENCE_NOT_VISIBLE',
      { signalVariableName: 'rAceleracion', operator: 'GT' as const, value: 1 },
    ],
    [
      'OPERATOR_NOT_APPLICABLE',
      { signalVariableName: 'xPiramidal', operator: 'GT' as const, value: 1 },
    ],
    [
      'INVALID_VALUE',
      { signalVariableName: 'iTipoBobinado', operator: 'EQUALS' as const, value: 7 },
    ],
    ['INVALID_VALUE', { signalVariableName: 'iTipoBobinado', operator: 'IN' as const, value: 1 }],
  ])('una condición no válida da INVALID_CONDITION con %s', (conditionReason, condition) => {
    const content = exampleWith('rEspiras', {
      conditionGroups: [
        { conditions: [{ signalVariableName: 'xPiramidal', operator: 'EQUALS', value: true }] },
        { conditions: [condition] },
      ],
    });
    expect(validateTemplateContent(content, EXAMPLE_VARIABLES)).toEqual([
      {
        signalVariableName: 'rEspiras',
        field: 'conditionGroups',
        reason: 'INVALID_CONDITION',
        conditionReason,
        group: 1,
        condition: 0,
      },
    ]);
  });

  it('una condición no puede mirar a una dimensión posterior', () => {
    const content = exampleWith('xResetAcumular', {
      conditionGroups: ONE_CONDITION,
      valueWhenHidden: false,
    });
    expect(validateTemplateContent(content, EXAMPLE_VARIABLES)).toContainEqual(
      expect.objectContaining({
        signalVariableName: 'xResetAcumular',
        conditionReason: 'LATER_DIMENSION',
      }),
    );
  });

  it.each([
    ['TOO_MANY_GROUPS', Array.from({ length: 6 }, () => ONE_CONDITION[0])],
    ['EMPTY_GROUP', [{ conditions: [] }]],
    [
      'TOO_MANY_CONDITIONS',
      [{ conditions: Array.from({ length: 11 }, () => ONE_CONDITION[0].conditions[0]) }],
    ],
  ])('los grupos se limitan: %s', (groupsReason, conditionGroups) => {
    const content = exampleWith('rEspiras', { conditionGroups });
    expect(validateTemplateContent(content, EXAMPLE_VARIABLES)).toContainEqual({
      signalVariableName: 'rEspiras',
      field: 'conditionGroups',
      reason: 'INVALID_CONDITION_GROUPS',
      groupsReason,
    });
  });

  it('con condiciones el valor cuando está oculta es obligatorio y válido; sin ellas no aplica', () => {
    expect(
      validateTemplateContent(
        exampleWith('rEspiras', { valueWhenHidden: null }),
        EXAMPLE_VARIABLES,
      ),
    ).toEqual([
      {
        signalVariableName: 'rEspiras',
        field: 'valueWhenHidden',
        reason: 'WHEN_HIDDEN_VALUE_REQUIRED',
      },
    ]);
    expect(
      validateTemplateContent(exampleWith('rEspiras', { valueWhenHidden: -1 }), EXAMPLE_VARIABLES),
    ).toEqual([
      {
        signalVariableName: 'rEspiras',
        field: 'valueWhenHidden',
        reason: 'INVALID_WHEN_HIDDEN_VALUE',
        valueReason: 'OUT_OF_RANGE',
      },
    ]);
    expect(
      validateTemplateContent(
        exampleWith('rTopeDerecho', { valueWhenHidden: 3 }),
        EXAMPLE_VARIABLES,
      ),
    ).toEqual([
      { signalVariableName: 'rTopeDerecho', field: 'valueWhenHidden', reason: 'NOT_APPLICABLE' },
    ]);
  });

  it('las condiciones no aplican a variables ocultas', () => {
    const content = exampleWith('rAceleracion', { conditionGroups: ONE_CONDITION });
    expect(validateTemplateContent(content, EXAMPLE_VARIABLES)).toContainEqual({
      signalVariableName: 'rAceleracion',
      field: 'conditionGroups',
      reason: 'NOT_APPLICABLE',
    });
  });

  it('detecta ciclos entre condiciones', () => {
    const content = exampleWith('xPiramidal', {
      conditionGroups: [
        {
          conditions: [
            { signalVariableName: 'rPiramidalTramoTopeIzquierdo', operator: 'GT', value: 0 },
          ],
        },
      ],
      valueWhenHidden: false,
    });
    expect(validateTemplateContent(content, EXAMPLE_VARIABLES)).toEqual([
      {
        signalVariableName: 'xPiramidal',
        field: 'conditionGroups',
        reason: 'CONDITION_CYCLE',
        cycle: ['xPiramidal', 'rPiramidalTramoTopeIzquierdo', 'xPiramidal'],
      },
    ]);
  });
});

describe('validateTemplateContent: disposición por dimensión (spec 27)', () => {
  it('cada variable visible va en la disposición de su dimensión', () => {
    const [first, second] = exampleTemplate().layouts;
    const content = {
      ...exampleTemplate(),
      layouts: [
        { ...first, rows: [...first.rows, layoutRow(layoutVariable('rEspiras'))] },
        {
          ...second,
          rows: second.rows.map((row) => ({
            items: row.items.filter(
              (item) => item.type !== 'VARIABLE' || item.signalVariableName !== 'rEspiras',
            ),
          })),
        },
      ],
    };
    expect(validateTemplateContent(content, EXAMPLE_VARIABLES)).toEqual([
      {
        dimension: 1,
        row: 2,
        item: 0,
        signalVariableName: 'rEspiras',
        reason: 'WRONG_DIMENSION_LAYOUT',
      },
      { dimension: 2, signalVariableName: 'rEspiras', reason: 'VARIABLE_NOT_PLACED' },
    ]);
  });

  it('una dimensión sin disposición cuenta como vacía; una disposición duplicada o de una dimensión sin variables se rechaza', () => {
    const [first, second] = exampleTemplate().layouts;
    const issues = validateTemplateContent(
      {
        ...exampleTemplate(),
        layouts: [first, first, { dimension: 3, rows: [layoutRow({ type: 'SPACER', span: 3 })] }],
      },
      EXAMPLE_VARIABLES,
    );
    expect(issues).toContainEqual({ dimension: 1, reason: 'DUPLICATED_DIMENSION' });
    expect(issues).toContainEqual({ dimension: 3, reason: 'UNUSED_DIMENSION' });
    expect(issues).toContainEqual({
      dimension: 2,
      signalVariableName: 'sNombreBobinado',
      reason: 'VARIABLE_NOT_PLACED',
    });
    expect(second.dimension).toBe(2);
  });
});

describe('resolveRecipeTemplate: dimensiones (spec 27)', () => {
  it('encadena las dimensiones por su variable de bucle, con nombre y disposición', () => {
    const resolved = resolveRecipeTemplate(exampleTemplate(), EXAMPLE_VARIABLES);
    expect(resolved.isValid).toBe(true);
    expect(
      resolved.dimensions.map(({ layout, ...dimension }) => ({
        ...dimension,
        rows: layout.rows.length,
      })),
    ).toEqual([
      { number: 1, name: null, titleVariable: null, repeatVariable: 'iNumBobinados', rows: 2 },
      {
        number: 2,
        name: 'Bobinado',
        titleVariable: 'sNombreBobinado',
        repeatVariable: null,
        rows: 2,
      },
    ]);
  });

  it('una variable de bucle que deja de valer bloquea la activación', () => {
    const variables = EXAMPLE_VARIABLES.map((entry) =>
      entry.signalVariableName === 'iNumBobinados' ? { ...entry, dataType: 'Float' } : entry,
    );
    const resolved = resolveRecipeTemplate(exampleTemplate(), variables);
    expect(resolved.isValid).toBe(false);
    expect(resolved.staleConfig).toContainEqual({
      signalVariableName: 'iNumBobinados',
      field: 'repeatsDimension',
      reason: 'INVALID_REPEAT_VARIABLE',
      repeatReason: 'NOT_AN_INTEGER',
    });
    expect(resolved.dimensions.map((dimension) => dimension.number)).toEqual([1]);
    expect(resolved.staleConfig).toContainEqual({
      signalVariableName: 'rEspiras',
      field: 'dimension',
      reason: 'DIMENSION_GAP',
    });
  });

  it('una condición cuya variable desaparece ignora todos los grupos de la variable', () => {
    const variables = EXAMPLE_VARIABLES.filter(
      (entry) => entry.signalVariableName !== 'iTipoBobinado',
    );
    const resolved = resolveRecipeTemplate(exampleTemplate(), variables);
    const tramo = resolved.configs.find(
      (entry) => entry.signalVariableName === 'rPiramidalTramoTopeIzquierdo',
    );
    expect(tramo).toMatchObject({ conditionGroups: null, valueWhenHidden: null });
    expect(resolved.staleConfig).toContainEqual({
      signalVariableName: 'rPiramidalTramoTopeIzquierdo',
      field: 'conditionGroups',
      reason: 'CONDITION_REFERENCE_INVALID',
    });
    expect(resolved.isValid).toBe(true);
  });

  it('un ciclo de condiciones guardado ignora las condiciones de las variables del ciclo', () => {
    const configs = exampleConfigs().map((entry) =>
      entry.signalVariableName === 'xPiramidal'
        ? {
            ...entry,
            conditionGroups: [
              {
                conditions: [
                  {
                    signalVariableName: 'rPiramidalTramoTopeIzquierdo',
                    operator: 'GT' as const,
                    value: 0,
                  },
                ],
              },
            ],
            valueWhenHidden: false,
          }
        : entry,
    );
    const resolved = resolveRecipeTemplate(exampleTemplate(configs), EXAMPLE_VARIABLES);
    expect(
      resolved.staleConfig.filter((stale) => stale.reason === 'CONDITION_REFERENCE_INVALID'),
    ).toEqual([
      {
        signalVariableName: 'xPiramidal',
        field: 'conditionGroups',
        reason: 'CONDITION_REFERENCE_INVALID',
      },
      {
        signalVariableName: 'rPiramidalTramoTopeIzquierdo',
        field: 'conditionGroups',
        reason: 'CONDITION_REFERENCE_INVALID',
      },
    ]);
    expect(
      resolved.configs
        .filter((entry) =>
          ['xPiramidal', 'rPiramidalTramoTopeIzquierdo'].includes(entry.signalVariableName),
        )
        .map((entry) => entry.conditionGroups),
    ).toEqual([null, null]);
  });

  it('un valor cuando está oculta que deja de valer bloquea la activación', () => {
    const variables = EXAMPLE_VARIABLES.map((entry) =>
      entry.signalVariableName === 'rEspiras' ? { ...entry, min: 1 } : entry,
    );
    const resolved = resolveRecipeTemplate(exampleTemplate(), variables);
    expect(resolved.isValid).toBe(false);
    expect(resolved.staleConfig).toContainEqual({
      signalVariableName: 'rEspiras',
      field: 'valueWhenHidden',
      reason: 'INVALID_WHEN_HIDDEN_VALUE',
      valueReason: 'OUT_OF_RANGE',
    });
  });

  it('una variable de título que deja de valer se ignora', () => {
    const configs = exampleConfigs().map((entry) =>
      entry.signalVariableName === 'sNombreBobinado'
        ? { ...entry, mode: 'HIDDEN' as const }
        : entry,
    );
    const resolved = resolveRecipeTemplate(exampleTemplate(configs), EXAMPLE_VARIABLES);
    expect(resolved.dimensions[1].titleVariable).toBeNull();
    expect(resolved.dimensionSettings).toEqual([
      { number: 2, name: 'Bobinado', titleVariable: null },
    ]);
  });
});

describe('buildRecipeForm (spec 27, criterio backend 9)', () => {
  it('cada variable lleva su dimensión, su bucle y sus condiciones, sin valueWhenHidden', () => {
    const form = buildRecipeForm(
      { category: null, variables: EXAMPLE_VARIABLES, excludedCount: 0 },
      resolveRecipeTemplate(exampleTemplate(), EXAMPLE_VARIABLES),
    );
    const espiras = form.variables.find((entry) => entry.signalVariableName === 'rEspiras');
    expect(espiras).toMatchObject({ dimension: 2, repeatsDimension: false });
    expect(espiras?.conditionGroups).toHaveLength(1);
    expect(espiras).not.toHaveProperty('valueWhenHidden');
    expect(form.dimensions).toEqual([
      { number: 1, name: null, titleVariable: null, repeatVariable: 'iNumBobinados' },
      { number: 2, name: 'Bobinado', titleVariable: 'sNombreBobinado', repeatVariable: null },
    ]);
    expect(form.layouts.map((layout) => layout.dimension)).toEqual([1, 2]);
    expect(form.hiddenCount).toBe(1);
  });
});

describe('conditionCandidates (spec 27)', () => {
  it('las visibles de su dimensión o de una anterior, salvo ella misma', () => {
    const configs = exampleConfigs();
    const tramo = configs.find(
      (entry) => entry.signalVariableName === 'rPiramidalTramoTopeIzquierdo',
    ) as RecipeVariableConfig;
    const reset = configs.find(
      (entry) => entry.signalVariableName === 'xResetAcumular',
    ) as RecipeVariableConfig;
    expect(conditionCandidates(tramo, configs)).not.toContain('rPiramidalTramoTopeIzquierdo');
    expect(conditionCandidates(tramo, configs)).not.toContain('rAceleracion');
    expect(conditionCandidates(tramo, configs)).toContain('xPiramidal');
    expect(conditionCandidates(reset, configs)).toEqual([
      'sNombreReceta',
      'iTipoBobinado',
      'iNumBobinados',
    ]);
  });
});

describe('inspectVariableConfig con una variable sin tipo entero', () => {
  it('una variable de un tipo cualquiera en la dimensión 1 no tiene problemas', () => {
    expect(
      inspectVariableConfig(
        templateConfig('dLargo', 'EDITABLE'),
        recipeVariable('dLargo', 'Double'),
      ).issues,
    ).toEqual([]);
  });
});
