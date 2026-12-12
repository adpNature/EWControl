import { RecipeCondition } from '../entities/recipe-template.model';
import { RecipeVariable } from '../entities/recipe.model';
import {
  conditionHolds,
  conditionIssue,
  conditionText,
  conditionsSummary,
  findConditionCycle,
  groupsHold,
  initialConditionValue,
  operatorsFor,
  referencedVariables,
} from './recipe-conditions';

function variable(
  signalVariableName: string,
  dataType: string,
  extra: Partial<RecipeVariable> = {},
): RecipeVariable {
  return { signalVariableName, dataType, comment: null, min: null, max: null, ...extra };
}

const TIPO = variable('iTipoBobinado', 'Int16', {
  label: 'Tipo de bobinado',
  options: [
    { value: 0, label: 'A' },
    { value: 1, label: 'B' },
    { value: 2, label: 'C' },
  ],
});
const PIRAMIDAL = variable('xPiramidal', 'Boolean', { label: 'Piramidal' });
const ORTO = variable('xOrto', 'Boolean', { label: 'Ortocíclico' });
const ESPIRAS = variable('rEspiras', 'Float', { label: 'Espiras', min: 0, max: 100 });
const NOMBRE = variable('sNombre', 'String');
const VARIABLES = new Map(
  [TIPO, PIRAMIDAL, ORTO, ESPIRAS, NOMBRE].map((entry) => [entry.signalVariableName, entry]),
);

function condition(
  signalVariableName: string,
  operator: RecipeCondition['operator'],
  value: RecipeCondition['value'],
): RecipeCondition {
  return { signalVariableName, operator, value };
}

describe('recipe-conditions (docs/specs/27-dimensiones-subrecetas.md, "Condiciones")', () => {
  it('ofrece solo los operadores que aplican a cada tipo', () => {
    expect(operatorsFor(PIRAMIDAL)).toEqual(['EQUALS', 'NOT_EQUALS', 'IN', 'NOT_IN']);
    expect(operatorsFor(TIPO)).toContain('IN');
    expect(operatorsFor(TIPO)).toContain('GT');
    expect(operatorsFor(ESPIRAS)).toEqual(['EQUALS', 'NOT_EQUALS', 'GT', 'GTE', 'LT', 'LTE']);
    expect(operatorsFor(NOMBRE)).not.toContain('GT');
  });

  it('valida el operador y el valor frente a la variable referida', () => {
    expect(conditionIssue(condition('xPiramidal', 'GT', 1), PIRAMIDAL)).toBe(
      'OPERATOR_NOT_APPLICABLE',
    );
    expect(conditionIssue(condition('iTipoBobinado', 'IN', [1, 2]), TIPO)).toBeNull();
    expect(conditionIssue(condition('iTipoBobinado', 'IN', []), TIPO)).toBe('INVALID_VALUE');
    expect(conditionIssue(condition('iTipoBobinado', 'IN', [7]), TIPO)).toBe('INVALID_VALUE');
    expect(conditionIssue(condition('iTipoBobinado', 'EQUALS', [1]), TIPO)).toBe('INVALID_VALUE');
    expect(conditionIssue(condition('rEspiras', 'GT', 200), ESPIRAS)).toBe('INVALID_VALUE');
    expect(conditionIssue(condition('rEspiras', 'GT', 20), ESPIRAS)).toBeNull();
  });

  it.each([
    [condition('x', 'EQUALS', 2), 2, true],
    [condition('x', 'NOT_EQUALS', 2), 2, false],
    [condition('x', 'IN', [1, 2]), 1, true],
    [condition('x', 'NOT_IN', [1, 2]), 0, true],
    [condition('x', 'IN', 1), 1, false],
    [condition('x', 'NOT_IN', 1), 0, false],
    [condition('x', 'GT', 5), 6, true],
    [condition('x', 'GTE', 5), 5, true],
    [condition('x', 'LT', 5), 5, false],
    [condition('x', 'LTE', 5), 5, true],
    [condition('x', 'GT', 5), 'a', false],
  ])('%o con %o se cumple: %s', (rule, current, expected) => {
    expect(conditionHolds(rule, current)).toBe(expected);
  });

  it('Y dentro de un grupo, O entre grupos; sin grupos se ve siempre', () => {
    const groups = [
      { conditions: [condition('a', 'EQUALS', true), condition('b', 'EQUALS', true)] },
      { conditions: [condition('c', 'EQUALS', true)] },
    ];
    const values: Record<string, boolean> = { a: true, b: false, c: false };
    const holds = (rule: RecipeCondition) => conditionHolds(rule, values[rule.signalVariableName]);
    expect(groupsHold(groups, holds)).toBe(false);
    values['c'] = true;
    expect(groupsHold(groups, holds)).toBe(true);
    expect(groupsHold(null, () => false)).toBe(true);
    expect(referencedVariables(groups)).toEqual(['a', 'b', 'c']);
    expect(referencedVariables(undefined)).toEqual([]);
  });

  it('encuentra ciclos y los devuelve cerrados en la primera variable', () => {
    expect(
      findConditionCycle(
        new Map([
          ['a', ['b']],
          ['b', ['a']],
        ]),
      ),
    ).toEqual(['a', 'b', 'a']);
    expect(
      findConditionCycle(
        new Map([
          ['a', ['c']],
          ['b', ['c']],
        ]),
      ),
    ).toBeNull();
  });

  it('una condición nueva empieza con un valor válido para su variable', () => {
    expect(initialConditionValue(PIRAMIDAL, 'EQUALS')).toBe(true);
    expect(initialConditionValue(TIPO, 'IN')).toEqual([0]);
    expect(initialConditionValue(ESPIRAS, 'GT')).toBe(0);
    expect(initialConditionValue(NOMBRE, 'EQUALS')).toBe('');
    expect(initialConditionValue(variable('rX', 'Float'), 'GT')).toBe(0);
  });

  it('resume las condiciones en lenguaje natural', () => {
    const groups = [
      {
        conditions: [
          condition('iTipoBobinado', 'IN', [1, 2]),
          condition('xPiramidal', 'EQUALS', true),
        ],
      },
      { conditions: [condition('xOrto', 'EQUALS', true)] },
    ];
    expect(conditionsSummary(groups, VARIABLES)).toBe(
      'Se ve si Tipo de bobinado es B o C y Piramidal está activado, o si Ortocíclico está activado.',
    );
    expect(conditionsSummary(null, VARIABLES)).toBe('Se ve siempre.');
  });

  it.each([
    [condition('xPiramidal', 'NOT_EQUALS', true), 'Piramidal está desactivado'],
    [condition('iTipoBobinado', 'EQUALS', 2), 'Tipo de bobinado es C'],
    [condition('iTipoBobinado', 'NOT_EQUALS', 2), 'Tipo de bobinado no es C'],
    [condition('iTipoBobinado', 'NOT_IN', [0]), 'Tipo de bobinado no es A'],
    [condition('iTipoBobinado', 'NOT_IN', [0, 1]), 'Tipo de bobinado no es ni A ni B'],
    [condition('rEspiras', 'GTE', 3), 'Espiras es mayor o igual que 3'],
    [condition('sNombre', 'EQUALS', 'x'), 'sNombre es «x»'],
    [condition('desconocida', 'EQUALS', 1), 'desconocida es 1'],
  ])('%o se lee «%s»', (rule, text) => {
    expect(conditionText(rule, VARIABLES)).toBe(text);
  });

  it('con textos de Sí/No configurados, usa esos textos', () => {
    const sentido = variable('xSentido', 'Boolean', {
      label: 'Sentido',
      booleanLabels: { falseLabel: 'Horario', trueLabel: 'Antihorario' },
    });
    expect(
      conditionText(condition('xSentido', 'EQUALS', true), new Map([['xSentido', sentido]])),
    ).toBe('Sentido es Antihorario');
  });
});
