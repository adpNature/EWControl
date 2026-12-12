import { describe, expect, it } from 'vitest';
import {
  conditionHolds,
  conditionIssue,
  findConditionCycle,
  groupsHold,
  operatorsFor,
  type RecipeCondition,
  referencedVariables,
} from './recipe-conditions.vo';
import type { RecipeValueRules } from './recipe.vo';

function rules(dataType: string, extra: Partial<RecipeValueRules> = {}): RecipeValueRules {
  return { signalVariableName: 'x', dataType, comment: null, min: null, max: null, ...extra };
}

function condition(
  operator: RecipeCondition['operator'],
  value: RecipeCondition['value'],
): RecipeCondition {
  return { signalVariableName: 'x', operator, value };
}

const OPTIONS = [
  { value: 0, label: 'A' },
  { value: 1, label: 'B' },
  { value: 2, label: 'C' },
];

describe('operatorsFor (spec 27, "Condiciones")', () => {
  it('igual y distinto siempre; «es uno de» en Boolean, String y enteros con opciones; mayor/menor en números', () => {
    expect(operatorsFor(rules('Boolean'))).toEqual(['EQUALS', 'NOT_EQUALS', 'IN', 'NOT_IN']);
    expect(operatorsFor(rules('String'))).toEqual(['EQUALS', 'NOT_EQUALS', 'IN', 'NOT_IN']);
    expect(operatorsFor(rules('Int16', { options: OPTIONS }))).toEqual([
      'EQUALS',
      'NOT_EQUALS',
      'IN',
      'NOT_IN',
      'GT',
      'GTE',
      'LT',
      'LTE',
    ]);
    expect(operatorsFor(rules('Float'))).toEqual([
      'EQUALS',
      'NOT_EQUALS',
      'GT',
      'GTE',
      'LT',
      'LTE',
    ]);
  });
});

describe('conditionIssue', () => {
  it('el operador debe aplicar al tipo de la variable referida', () => {
    expect(conditionIssue(condition('GT', 1), rules('Boolean'))).toBe('OPERATOR_NOT_APPLICABLE');
    expect(conditionIssue(condition('IN', [1]), rules('Float'))).toBe('OPERATOR_NOT_APPLICABLE');
  });

  it('el valor debe ser válido para la variable referida', () => {
    const tipo = rules('Int16', { options: OPTIONS });
    expect(conditionIssue(condition('EQUALS', 2), tipo)).toBeNull();
    expect(conditionIssue(condition('EQUALS', 7), tipo)).toBe('INVALID_VALUE');
    expect(conditionIssue(condition('EQUALS', [2]), tipo)).toBe('INVALID_VALUE');
    expect(conditionIssue(condition('EQUALS', true), rules('Float'))).toBe('INVALID_VALUE');
  });

  it('«es uno de» lleva una lista de 1 a 50 valores válidos', () => {
    const tipo = rules('Int16', { options: OPTIONS });
    expect(conditionIssue(condition('IN', [1, 2]), tipo)).toBeNull();
    expect(conditionIssue(condition('NOT_IN', []), tipo)).toBe('INVALID_VALUE');
    expect(conditionIssue(condition('IN', 1), tipo)).toBe('INVALID_VALUE');
    expect(conditionIssue(condition('IN', [1, 9]), tipo)).toBe('INVALID_VALUE');
    const many = Array.from({ length: 51 }, (_, index) => `t${index}`);
    expect(conditionIssue(condition('IN', many), rules('String'))).toBe('INVALID_VALUE');
  });
});

describe('conditionHolds', () => {
  it.each([
    [condition('EQUALS', 2), 2, true],
    [condition('EQUALS', 2), 1, false],
    [condition('NOT_EQUALS', true), false, true],
    [condition('IN', [1, 2]), 2, true],
    [condition('IN', [1, 2]), 0, false],
    [condition('NOT_IN', ['a']), 'b', true],
    [condition('NOT_IN', ['a']), 'a', false],
    [condition('GT', 5), 6, true],
    [condition('GT', 5), 5, false],
    [condition('GTE', 5), 5, true],
    [condition('LT', 5), 4, true],
    [condition('LTE', 5), 6, false],
    [condition('GT', 5), 'texto', false],
    [condition('IN', 1), 1, false],
    [condition('NOT_IN', 1), 2, false],
  ])('%o con el valor %o se cumple: %s', (rule, current, expected) => {
    expect(conditionHolds(rule, current)).toBe(expected);
  });
});

describe('groupsHold (Y dentro del grupo, O entre grupos)', () => {
  const tipo = { signalVariableName: 'iTipo', operator: 'IN' as const, value: [1, 2] };
  const piramidal = { signalVariableName: 'xPiramidal', operator: 'EQUALS' as const, value: true };
  const orto = { signalVariableName: 'xOrto', operator: 'EQUALS' as const, value: true };
  const groups = [{ conditions: [tipo, piramidal] }, { conditions: [orto] }];
  const holdsWith = (current: Record<string, number | boolean>) => (rule: RecipeCondition) =>
    conditionHolds(rule, current[rule.signalVariableName]);

  it('sin grupos se ve siempre', () => {
    expect(groupsHold(null, () => false)).toBe(true);
    expect(groupsHold([], () => false)).toBe(true);
  });

  it('se cumple si todas las condiciones de algún grupo se cumplen', () => {
    expect(groupsHold(groups, holdsWith({ iTipo: 2, xPiramidal: true, xOrto: false }))).toBe(true);
    expect(groupsHold(groups, holdsWith({ iTipo: 2, xPiramidal: false, xOrto: false }))).toBe(
      false,
    );
    expect(groupsHold(groups, holdsWith({ iTipo: 0, xPiramidal: false, xOrto: true }))).toBe(true);
  });

  it('referencedVariables lista las variables sin repetir', () => {
    expect(referencedVariables([...groups, { conditions: [tipo] }])).toEqual([
      'iTipo',
      'xPiramidal',
      'xOrto',
    ]);
    expect(referencedVariables(null)).toEqual([]);
  });
});

describe('findConditionCycle', () => {
  it('devuelve el ciclo cerrándose en la primera variable', () => {
    const dependencies = new Map([
      ['a', ['b']],
      ['b', ['c']],
      ['c', ['a']],
    ]);
    expect(findConditionCycle(dependencies)).toEqual(['a', 'b', 'c', 'a']);
  });

  it('sin ciclos devuelve null, aunque varias dependan de la misma', () => {
    const dependencies = new Map([
      ['a', ['c']],
      ['b', ['c']],
      ['c', ['d']],
    ]);
    expect(findConditionCycle(dependencies)).toBeNull();
  });
});
