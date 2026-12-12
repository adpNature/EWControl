import { render, screen } from '@testing-library/angular';
import userEvent from '@testing-library/user-event';
import {
  RecipeTemplateVariable,
  RecipeVariableConfig,
} from '../../../recipes/entities/recipe-template.model';
import { BulkApplied, RecipeTemplateBulkBarComponent } from './recipe-template-bulk-bar.component';

function variable(
  name: string,
  dataType: string,
  config: Partial<RecipeVariableConfig> = {},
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
      ...config,
    },
  };
}

const VARIABLES = [
  variable('iNumBobinados', 'Int16', { min: 1, max: 10, repeatsDimension: true }),
  variable('xPiramidal', 'Boolean', { label: 'Piramidal' }),
  variable('rEspiras', 'Float', { dimension: 2, defaultValue: 5 }),
  variable('rTope', 'Float', { dimension: 2 }),
];

async function renderBar(selected: string[]) {
  const applied = vi.fn();
  const clearSelection = vi.fn();
  await render(RecipeTemplateBulkBarComponent, {
    inputs: {
      variables: VARIABLES,
      selected: new Set(selected),
      dimensionNames: { [2]: 'Bobinado' },
    },
    on: { applied, clearSelection },
  });
  return { applied, clearSelection, last: () => applied.mock.lastCall?.[0] as BulkApplied };
}

describe('RecipeTemplateBulkBarComponent (docs/specs/27-dimensiones-subrecetas.md)', () => {
  it('anuncia las seleccionadas y quita la selección', async () => {
    const { clearSelection } = await renderBar(['rEspiras', 'rTope']);

    expect(screen.getByRole('heading', { name: '2 seleccionadas' })).toHaveAttribute(
      'aria-live',
      'polite',
    );
    await userEvent.click(screen.getByRole('button', { name: 'Quitar selección' }));
    expect(clearSelection).toHaveBeenCalled();
  });

  it('cada acción se abre en su panel y anuncia el resultado con lo que se ha saltado', async () => {
    const { last } = await renderBar(['iNumBobinados', 'rEspiras']);

    const mode = screen.getByRole('button', { name: 'Modo' });
    await userEvent.click(mode);
    expect(mode).toHaveAttribute('aria-expanded', 'true');
    await userEvent.selectOptions(
      screen.getByRole('combobox', { name: 'Modo de las seleccionadas' }),
      'HIDDEN',
    );
    await userEvent.click(screen.getByRole('button', { name: 'Aplicar' }));

    expect(last().action).toBe('Modo «Oculta»');
    expect(last().result.applied).toEqual(['rEspiras']);
    expect(
      screen.getByText(
        'Modo «Oculta». Aplicado a 1 de 2. No se ha aplicado a: iNumBobinados (es la variable de bucle).',
      ),
    ).toHaveAttribute('aria-live', 'polite');
  });

  it('las condiciones usan el editor de grupos y dicen cuántas no admiten cada variable', async () => {
    const { last } = await renderBar(['xPiramidal', 'rEspiras']);

    await userEvent.click(screen.getByRole('button', { name: 'Condiciones' }));
    expect(screen.getByRole('button', { name: 'Añadir condición a todas' })).toBeDisabled();
    await userEvent.click(screen.getByRole('button', { name: 'Añadir condición' }));
    const variableSelect = screen.getByRole('combobox', { name: 'Variable' });
    expect(variableSelect).toHaveTextContent('Piramidal (no la admite 1)');
    expect(variableSelect).toHaveTextContent('rTope (no la admite 1)');
    await userEvent.selectOptions(variableSelect, 'xPiramidal');

    await userEvent.click(screen.getByRole('button', { name: 'Añadir condición a todas' }));
    expect(last().action).toBe('Añadir condición');
    expect(last().result.applied).toEqual(['rEspiras']);
    expect(last().result.skipped).toEqual([
      { signalVariableName: 'xPiramidal', reason: 'la condición mira a sí misma' },
    ]);

    await userEvent.click(screen.getByRole('button', { name: 'Quitar condiciones' }));
    expect(last().action).toBe('Quitar condiciones');
  });

  it('el valor cuando están ocultas admite un valor común solo si son del mismo tipo', async () => {
    const { last } = await renderBar(['xPiramidal', 'rEspiras']);
    await userEvent.click(screen.getByRole('button', { name: 'Valor cuando está oculta' }));

    expect(screen.getByRole('radio', { name: /Un valor común/ })).toBeDisabled();
    await userEvent.click(screen.getByRole('button', { name: 'Aplicar' }));
    expect(last().result.skipped.map((skip) => skip.reason)).toEqual([
      'no tiene condiciones',
      'no tiene condiciones',
    ]);
  });

  it('con variables del mismo tipo se puede escribir el valor común', async () => {
    const { last } = await renderBar(['rEspiras', 'rTope']);
    await userEvent.click(screen.getByRole('button', { name: 'Valor cuando está oculta' }));

    await userEvent.click(screen.getByRole('radio', { name: 'Un valor común' }));
    await userEvent.type(screen.getByRole('spinbutton', { name: 'Valor común' }), '7');
    await userEvent.click(screen.getByRole('button', { name: 'Aplicar' }));

    expect(last().action).toBe('Valor cuando está oculta');
  });

  it('pasa las seleccionadas a otra dimensión', async () => {
    const { last } = await renderBar(['xPiramidal']);
    await userEvent.click(screen.getByRole('button', { name: 'Dimensión' }));

    await userEvent.selectOptions(
      screen.getByRole('combobox', { name: 'Pasar las seleccionadas a' }),
      '2',
    );
    await userEvent.click(screen.getByRole('button', { name: 'Aplicar' }));

    expect(last().action).toBe('Pasar a 2 · Bobinado');
    expect(last().result.variables[1].config.dimension).toBe(2);
  });
});
