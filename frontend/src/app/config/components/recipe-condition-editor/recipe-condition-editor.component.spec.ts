import { render, screen, within } from '@testing-library/angular';
import userEvent from '@testing-library/user-event';
import {
  ConditionGroup,
  RecipeTemplateVariable,
  RecipeVariableConfig,
} from '../../../recipes/entities/recipe-template.model';
import { RecipeConditionEditorComponent } from './recipe-condition-editor.component';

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

const TIPO = variable('iTipo', 'Int16', {
  label: 'Tipo de bobinado',
  options: [
    { value: 0, label: 'A' },
    { value: 1, label: 'B' },
    { value: 2, label: 'C' },
  ],
});
const PIRAMIDAL = variable('xPiramidal', 'Boolean', { label: 'Piramidal' });
const TOPE = variable('rTope', 'Float', { label: 'Tope' });
const VARIABLES = [TIPO, PIRAMIDAL, TOPE];

async function renderEditor(groups: ConditionGroup[] | null, errors?: Record<string, string>) {
  const groupsChange = vi.fn();
  const view = await render(RecipeConditionEditorComponent, {
    inputs: { groups, candidates: VARIABLES, variables: VARIABLES, errors },
    on: { groupsChange },
  });
  return {
    view,
    groupsChange,
    last: () => groupsChange.mock.lastCall?.[0] as ConditionGroup[] | null,
  };
}

describe('RecipeConditionEditorComponent (docs/specs/27-dimensiones-subrecetas.md)', () => {
  it('sin condiciones se ve siempre y «Añadir condición» crea una con la primera variable', async () => {
    const { last } = await renderEditor(null);

    expect(screen.getByText('Se ve siempre.')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Añadir condición' }));

    expect(last()).toEqual([
      { conditions: [{ signalVariableName: 'iTipo', operator: 'EQUALS', value: 0 }] },
    ]);
  });

  it('cada alternativa es un grupo con su resumen en lenguaje natural', async () => {
    await renderEditor([
      {
        conditions: [
          { signalVariableName: 'iTipo', operator: 'IN', value: [1, 2] },
          { signalVariableName: 'xPiramidal', operator: 'EQUALS', value: true },
        ],
      },
      { conditions: [{ signalVariableName: 'rTope', operator: 'GT', value: 5 }] },
    ]);

    expect(screen.getByRole('group', { name: 'Alternativa 1' })).toBeInTheDocument();
    expect(screen.getByRole('group', { name: 'Alternativa 2' })).toBeInTheDocument();
    const summary = screen.getByText(/^Se ve si/);
    expect(summary).toHaveAttribute('aria-live', 'polite');
    expect(summary).toHaveTextContent(/Tipo de bobinado .*B.*C.* y Piramidal .*, o si Tope .*5/);
  });

  it('solo ofrece los operadores del tipo y cambiar a «es uno de» convierte el valor en lista', async () => {
    const { last } = await renderEditor([
      { conditions: [{ signalVariableName: 'iTipo', operator: 'EQUALS', value: 2 }] },
    ]);

    const operator = screen.getByRole('combobox', { name: 'Condición' });
    expect(within(operator).getByRole('option', { name: 'es uno de' })).toBeInTheDocument();
    await userEvent.selectOptions(operator, 'IN');

    expect(last()).toEqual([
      { conditions: [{ signalVariableName: 'iTipo', operator: 'IN', value: [2] }] },
    ]);
  });

  it('un Boolean no admite comparaciones de mayor o menor', async () => {
    await renderEditor([
      { conditions: [{ signalVariableName: 'xPiramidal', operator: 'EQUALS', value: true }] },
    ]);

    const operator = screen.getByRole('combobox', { name: 'Condición' });
    expect(within(operator).queryByRole('option', { name: 'mayor que' })).toBeNull();
  });

  it('«es uno de» sobre un desplegable se marca con casillas', async () => {
    const { last } = await renderEditor([
      { conditions: [{ signalVariableName: 'iTipo', operator: 'IN', value: [2] }] },
    ]);

    const values = screen.getByRole('group', { name: 'Valores' });
    expect(within(values).getByRole('checkbox', { name: 'C' })).toBeChecked();
    await userEvent.click(within(values).getByRole('checkbox', { name: 'B' }));

    expect(last()?.[0].conditions[0].value).toEqual([2, 1]);
  });

  it('cambiar de variable ajusta el operador y el valor a su tipo', async () => {
    const { last } = await renderEditor([
      { conditions: [{ signalVariableName: 'rTope', operator: 'GT', value: 5 }] },
    ]);

    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Variable' }), 'xPiramidal');

    expect(last()).toEqual([
      { conditions: [{ signalVariableName: 'xPiramidal', operator: 'EQUALS', value: true }] },
    ]);
  });

  it('añade condiciones (y) y alternativas (o), y quitar la última deja la variable sin condiciones', async () => {
    const groups: ConditionGroup[] = [
      { conditions: [{ signalVariableName: 'rTope', operator: 'GT', value: 5 }] },
    ];
    const { last } = await renderEditor(groups);

    await userEvent.click(screen.getByRole('button', { name: 'Añadir condición' }));
    expect(last()?.[0].conditions).toHaveLength(2);
    await userEvent.click(screen.getByRole('button', { name: 'Añadir alternativa' }));
    expect(last()).toHaveLength(2);
    await userEvent.click(
      screen.getByRole('button', { name: 'Quitar la condición 1 de la alternativa 1' }),
    );
    expect(last()).toBeNull();
  });

  it('marca el error de la condición concreta', async () => {
    await renderEditor(
      [{ conditions: [{ signalVariableName: 'rTope', operator: 'GT', value: 5 }] }],
      { ['0.0']: 'Esa variable está en una dimensión posterior.' },
    );

    expect(screen.getByText('Esa variable está en una dimensión posterior.')).toBeInTheDocument();
  });

  it('una referencia que ya no es candidata se señala en el desplegable', async () => {
    await renderEditor([
      { conditions: [{ signalVariableName: 'rBorrada', operator: 'EQUALS', value: 1 }] },
    ]);

    expect(screen.getByRole('option', { name: 'rBorrada (no válida aquí)' })).toBeInTheDocument();
  });
});
