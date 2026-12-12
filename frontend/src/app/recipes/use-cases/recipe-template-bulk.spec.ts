import {
  RecipeCondition,
  RecipeTemplateVariable,
  RecipeVariableConfig,
} from '../entities/recipe-template.model';
import {
  bulkAddAlternative,
  bulkAddCondition,
  bulkClearConditions,
  bulkConditionCandidates,
  bulkReplaceConditions,
  bulkSetDimension,
  bulkSetMode,
  bulkSetValueWhenHidden,
  bulkSummary,
  sameDataType,
  undoBulk,
} from './recipe-template-bulk';

function variable(
  name: string,
  dataType: string,
  overrides: Partial<RecipeVariableConfig> = {},
): RecipeTemplateVariable {
  return {
    signalVariableName: name,
    dataType,
    comment: null,
    mappingMin: null,
    mappingMax: null,
    isUnconfigured: false,
    suggestedOptions: null,
    suggestedBooleanLabels: null,
    config: {
      mode: 'EDITABLE',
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
      ...overrides,
    },
  };
}

const byName = (variables: RecipeTemplateVariable[], name: string) =>
  variables.find((entry) => entry.signalVariableName === name)!;

const TIPO_C: RecipeCondition = { signalVariableName: 'iTipo', operator: 'EQUALS', value: 2 };

/** Ejemplo de la spec 27: un bucle, un desplegable y variables de bobinado. */
function example(): RecipeTemplateVariable[] {
  return [
    variable('iNumBobinados', 'Int16', { min: 1, max: 10, repeatsDimension: true }),
    variable('iTipo', 'Int16', {
      options: [
        { value: 0, label: 'A' },
        { value: 2, label: 'C' },
      ],
    }),
    variable('rEspiras', 'Float', { dimension: 2, defaultValue: 5 }),
    variable('rTope', 'Float', { dimension: 2 }),
    variable('xPiramidal', 'Boolean', { dimension: 2 }),
    variable('rOculta', 'Float', { mode: 'HIDDEN' }),
  ];
}

describe('recipe-template-bulk (docs/specs/27-dimensiones-subrecetas.md, "Selección múltiple")', () => {
  describe('dimensión', () => {
    it('pasa las seleccionadas a la dimensión y explica las que se saltan', () => {
      const variables = [
        ...example(),
        variable('rVel', 'Float', {
          conditionGroups: [
            { conditions: [{ ...TIPO_C, signalVariableName: 'rTope', operator: 'GT', value: 1 }] },
          ],
          valueWhenHidden: 0,
          dimension: 3,
        }),
      ];
      const result = bulkSetDimension(
        variables,
        new Set(['rEspiras', 'rTope', 'iNumBobinados', 'rVel']),
        3,
      );
      expect(result.applied).toEqual(['iNumBobinados', 'rEspiras', 'rTope', 'rVel']);
      expect(byName(result.variables, 'rTope').config.dimension).toBe(3);
      expect(result.previous.map((entry) => entry.config.dimension)).toEqual([1, 2, 2, 3]);
    });

    it('no deja una condición mirando a una dimensión posterior ni la usa una anterior', () => {
      const variables = [
        ...example(),
        variable('rVel', 'Float', {
          dimension: 2,
          conditionGroups: [
            { conditions: [{ signalVariableName: 'rTope', operator: 'GT', value: 1 }] },
          ],
          valueWhenHidden: 0,
        }),
      ];
      const later = bulkSetDimension(variables, new Set(['rVel']), 1);
      expect(later.skipped).toEqual([
        { signalVariableName: 'rVel', reason: 'la condición mira a una dimensión posterior' },
      ]);
      const used = bulkSetDimension(variables, new Set(['rTope']), 3);
      expect(used.skipped[0].reason).toBe(
        'la usan las condiciones de rVel, en una dimensión anterior',
      );
      const both = bulkSetDimension(variables, new Set(['rTope', 'rVel']), 3);
      expect(both.skipped).toEqual([]);
    });

    it('la variable de bucle necesita dimensión siguiente y no puede chocar con otra', () => {
      const variables = [
        ...example(),
        variable('iCapas', 'Int16', { dimension: 2, min: 1, max: 5, repeatsDimension: true }),
      ];
      expect(bulkSetDimension(variables, new Set(['iNumBobinados']), 4).skipped[0].reason).toBe(
        'es la variable de bucle y la dimensión 4 no tiene siguiente',
      );
      expect(bulkSetDimension(variables, new Set(['iNumBobinados']), 2).skipped[0].reason).toBe(
        'la dimensión 2 ya tiene variable de bucle (iCapas)',
      );
    });
  });

  describe('modo', () => {
    it('cambia el modo y las que pasan a fijas toman su valor por defecto', () => {
      const result = bulkSetMode(example(), new Set(['rEspiras', 'rTope']), 'FIXED_VISIBLE');
      expect(byName(result.variables, 'rEspiras').config.fixedValue).toBe(5);
      expect(byName(result.variables, 'rTope').config).toMatchObject({
        mode: 'FIXED_VISIBLE',
        fixedValue: null,
      });
    });

    it('no oculta la de bucle, la de título ni las que usan otras condiciones', () => {
      const variables = [
        ...example(),
        variable('rTramo', 'Float', {
          dimension: 2,
          conditionGroups: [
            { conditions: [{ signalVariableName: 'xPiramidal', operator: 'EQUALS', value: true }] },
          ],
          valueWhenHidden: 0,
        }),
      ];
      const result = bulkSetMode(
        variables,
        new Set(['iNumBobinados', 'rTope', 'xPiramidal', 'rEspiras']),
        'HIDDEN',
        new Set(['rTope']),
      );
      expect(result.applied).toEqual(['rEspiras']);
      expect(result.skipped).toEqual([
        { signalVariableName: 'iNumBobinados', reason: 'es la variable de bucle' },
        { signalVariableName: 'rTope', reason: 'es la variable para el título de su dimensión' },
        { signalVariableName: 'xPiramidal', reason: 'la usan las condiciones de rTramo' },
      ]);
      const together = bulkSetMode(variables, new Set(['xPiramidal', 'rTramo']), 'HIDDEN');
      expect(together.skipped).toEqual([]);
    });

    it('las que ya tienen ese modo no cambian', () => {
      const result = bulkSetMode(example(), new Set(['rTope']), 'EDITABLE');
      expect(byName(result.variables, 'rTope')).toEqual({ ...byName(example(), 'rTope') });
    });
  });

  describe('condiciones', () => {
    it('añade la condición a cada alternativa y empieza el valor cuando está oculta con el valor por defecto', () => {
      const variables = example().map((entry) =>
        entry.signalVariableName === 'rTope'
          ? variable('rTope', 'Float', {
              dimension: 2,
              conditionGroups: [
                {
                  conditions: [
                    { signalVariableName: 'xPiramidal', operator: 'EQUALS', value: true },
                  ],
                },
                { conditions: [{ signalVariableName: 'iNumBobinados', operator: 'GT', value: 2 }] },
              ],
              valueWhenHidden: 1,
            })
          : entry,
      );
      const result = bulkAddCondition(variables, new Set(['rEspiras', 'rTope']), [TIPO_C]);
      expect(byName(result.variables, 'rEspiras').config).toMatchObject({
        conditionGroups: [{ conditions: [TIPO_C] }],
        valueWhenHidden: 5,
      });
      expect(
        byName(result.variables, 'rTope').config.conditionGroups?.map(
          (group) => group.conditions.length,
        ),
      ).toEqual([2, 2]);
      expect(byName(result.variables, 'rTope').config.valueWhenHidden).toBe(1);
    });

    it('salta las ocultas, la de bucle, la propia variable, las de dimensión posterior y los tipos que no aplican', () => {
      const result = bulkAddCondition(
        example(),
        new Set(['rOculta', 'iNumBobinados', 'iTipo', 'rEspiras']),
        [TIPO_C],
      );
      expect(result.skipped).toEqual([
        { signalVariableName: 'iNumBobinados', reason: 'es la variable de bucle' },
        { signalVariableName: 'iTipo', reason: 'la condición mira a sí misma' },
        { signalVariableName: 'rOculta', reason: 'no se ve en el formulario' },
      ]);
      const later = bulkAddCondition(example(), new Set(['iTipo']), [
        { signalVariableName: 'rTope', operator: 'GT', value: 1 },
      ]);
      expect(later.skipped[0].reason).toBe('la condición mira a una dimensión posterior');
      const wrongType = bulkAddCondition(example(), new Set(['rEspiras']), [
        { signalVariableName: 'xPiramidal', operator: 'GT', value: 1 },
      ]);
      expect(wrongType.skipped[0].reason).toBe('el tipo de la variable no admite esa condición');
    });

    it('no crea ciclos entre las seleccionadas', () => {
      const result = bulkAddCondition(example(), new Set(['rEspiras', 'rTope']), [
        { signalVariableName: 'rTope', operator: 'GT', value: 1 },
      ]);
      expect(result.applied).toEqual(['rEspiras']);
      expect(result.skipped[0]).toEqual({
        signalVariableName: 'rTope',
        reason: 'la condición mira a sí misma',
      });
      const cycle = bulkAddCondition(result.variables, new Set(['rTope']), [
        { signalVariableName: 'rEspiras', operator: 'GT', value: 1 },
      ]);
      expect(cycle.skipped[0].reason).toMatch(/^crearía un ciclo: /);
    });

    it('añade alternativas, sustituye y quita condiciones', () => {
      const alternative = bulkAddAlternative(example(), new Set(['rEspiras']), [
        { conditions: [TIPO_C] },
        { conditions: [{ signalVariableName: 'xPiramidal', operator: 'EQUALS', value: true }] },
      ]);
      expect(byName(alternative.variables, 'rEspiras').config.conditionGroups).toHaveLength(2);

      const replaced = bulkReplaceConditions(alternative.variables, new Set(['rEspiras']), [
        { conditions: [TIPO_C] },
      ]);
      expect(byName(replaced.variables, 'rEspiras').config.conditionGroups).toEqual([
        { conditions: [TIPO_C] },
      ]);

      const cleared = bulkClearConditions(replaced.variables, new Set(['rEspiras']));
      expect(byName(cleared.variables, 'rEspiras').config).toMatchObject({
        conditionGroups: null,
        valueWhenHidden: null,
      });
    });

    it('respeta los límites de alternativas y de condiciones por alternativa', () => {
      const five = Array.from({ length: 5 }, () => ({ conditions: [TIPO_C] }));
      const full = example().map((entry) =>
        entry.signalVariableName === 'rEspiras'
          ? { ...entry, config: { ...entry.config, conditionGroups: five, valueWhenHidden: 0 } }
          : entry,
      );
      expect(
        bulkAddAlternative(full, new Set(['rEspiras']), [{ conditions: [TIPO_C] }]).skipped[0]
          .reason,
      ).toBe('pasaría de 5 alternativas');
      const ten = Array.from({ length: 10 }, () => TIPO_C);
      expect(bulkAddCondition(example(), new Set(['rEspiras']), [...ten, TIPO_C]).applied).toEqual(
        [],
      );
    });

    it('la barra solo ofrece variables que valen para alguna seleccionada y dice cuántas no', () => {
      const candidates = bulkConditionCandidates(example(), new Set(['iTipo', 'rEspiras']));
      expect(
        candidates.map((entry) => [entry.variable.signalVariableName, entry.unsupported]),
      ).toEqual([
        ['iNumBobinados', 0],
        ['iTipo', 1],
        ['rTope', 1],
        ['xPiramidal', 1],
      ]);
    });
  });

  describe('valor cuando está oculta', () => {
    const conditioned = () =>
      bulkAddCondition(example(), new Set(['rEspiras', 'rTope']), [TIPO_C]).variables;

    it('usa el valor por defecto de cada una o un valor común', () => {
      const byDefault = bulkSetValueWhenHidden(
        conditioned(),
        new Set(['rEspiras', 'rTope', 'iTipo']),
        { kind: 'DEFAULT' },
      );
      expect(byDefault.applied).toEqual(['rEspiras']);
      expect(byDefault.skipped).toEqual([
        { signalVariableName: 'iTipo', reason: 'no tiene condiciones' },
        { signalVariableName: 'rTope', reason: 'no tiene valor por defecto' },
      ]);
      const common = bulkSetValueWhenHidden(conditioned(), new Set(['rEspiras', 'rTope']), {
        kind: 'VALUE',
        value: 0,
      });
      expect(common.applied).toEqual(['rEspiras', 'rTope']);
      expect(byName(common.variables, 'rTope').config.valueWhenHidden).toBe(0);
    });

    it('salta las que no admiten el valor común', () => {
      const variables = conditioned().map((entry) =>
        entry.signalVariableName === 'rTope'
          ? { ...entry, config: { ...entry.config, min: 10 } }
          : entry,
      );
      const result = bulkSetValueWhenHidden(variables, new Set(['rTope']), {
        kind: 'VALUE',
        value: 0,
      });
      expect(result.skipped[0].reason).toBe('el valor no le vale: mínimo 10');
    });

    it('solo hay valor común si todas son del mismo tipo', () => {
      expect(sameDataType(example(), new Set(['rEspiras', 'rTope']))).toBe('Float');
      expect(sameDataType(example(), new Set(['rEspiras', 'iTipo']))).toBeNull();
    });
  });

  describe('resumen y deshacer', () => {
    it('resume lo aplicado y lo saltado', () => {
      expect(bulkSummary({ applied: ['a'], skipped: [] })).toBe(
        'Aplicado a la variable seleccionada.',
      );
      expect(bulkSummary({ applied: ['a', 'b'], skipped: [] })).toBe(
        'Aplicado a las 2 seleccionadas.',
      );
      expect(
        bulkSummary({ applied: ['a'], skipped: [{ signalVariableName: 'b', reason: 'motivo' }] }),
      ).toBe('Aplicado a 1 de 2. No se ha aplicado a: b (motivo).');
    });

    it('deshacer devuelve las variables cambiadas a su estado anterior', () => {
      const before = example();
      const result = bulkSetDimension(before, new Set(['rEspiras', 'iTipo']), 2);
      const undone = undoBulk(result.variables, result.previous);
      expect(undone).toEqual(before);
    });
  });
});
