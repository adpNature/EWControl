import { BadRequestException, ValidationPipe } from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import { RecipeTemplateContentDto } from './recipe-template.dto';
import { CreateRecipeDto } from './recipe.dto';

/**
 * Forma del body de las dimensiones y subrecetas (docs/specs/27-dimensiones-subrecetas.md,
 * "Seguridad"): profundidad acotada por estructura y valores de condición acotados.
 */
const pipe = new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true });

function validate(metatype: new () => unknown, value: unknown) {
  return pipe.transform(value, { type: 'body', metatype });
}

function node(depth: number): Record<string, unknown> {
  return depth === 0
    ? { values: [] }
    : { values: [{ signalVariableName: 'x', value: 1 }], subrecipes: [node(depth - 1)] };
}

describe('CreateRecipeDto con subrecetas (spec 27)', () => {
  it('admite subrecetas hasta la dimensión 4', async () => {
    await expect(
      validate(CreateRecipeDto, { title: 'Bobina', values: [], subrecipes: [node(2)] }),
    ).resolves.toBeDefined();
  });

  it('rechaza un quinto nivel', async () => {
    await expect(
      validate(CreateRecipeDto, { title: 'Bobina', values: [], subrecipes: [node(3)] }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rechaza más de 50 subrecetas en un nivel y campos no declarados', async () => {
    const many = Array.from({ length: 51 }, () => ({ values: [] }));
    await expect(
      validate(CreateRecipeDto, { title: 'Bobina', values: [], subrecipes: many }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      validate(CreateRecipeDto, {
        title: 'Bobina',
        values: [],
        subrecipes: [{ values: [], title: 'x' }],
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
});

describe('RecipeTemplateContentDto con dimensiones y condiciones (spec 27)', () => {
  function content(condition: Record<string, unknown>) {
    return {
      variables: [
        {
          signalVariableName: 'rEspiras',
          mode: 'EDITABLE',
          dimension: 2,
          conditionGroups: [{ conditions: [condition] }],
          valueWhenHidden: 0,
        },
      ],
      dimensions: [{ number: 2, name: 'Bobinado', titleVariable: null }],
      layouts: [{ dimension: 1, rows: [] }],
    };
  }

  it('admite una condición con un valor o con una lista de valores', async () => {
    for (const value of [2, true, 'C', [1, 2]]) {
      await expect(
        validate(
          RecipeTemplateContentDto,
          content({ signalVariableName: 'iTipo', operator: 'IN', value }),
        ),
      ).resolves.toBeDefined();
    }
  });

  it('rechaza operadores desconocidos, objetos como valor y listas de más de 50', async () => {
    for (const condition of [
      { signalVariableName: 'iTipo', operator: 'MATCHES', value: 1 },
      { signalVariableName: 'iTipo', operator: 'EQUALS', value: { $ne: 1 } },
      { signalVariableName: 'iTipo', operator: 'IN', value: [[1]] },
      { signalVariableName: 'iTipo', operator: 'IN', value: Array.from({ length: 51 }, () => 1) },
    ]) {
      await expect(validate(RecipeTemplateContentDto, content(condition))).rejects.toBeInstanceOf(
        BadRequestException,
      );
    }
  });
});
