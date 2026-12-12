import { render, screen, within } from '@testing-library/angular';
import userEvent from '@testing-library/user-event';
import {
  RecipeTemplateVariable,
  RecipeVariableConfig,
} from '../../../recipes/entities/recipe-template.model';
import { RecipeTemplateVariableRowComponent } from './recipe-template-variable-row.component';

function variable(
  overrides: Partial<RecipeTemplateVariable> = {},
  config: Partial<RecipeVariableConfig> = {},
): RecipeTemplateVariable {
  return {
    signalVariableName: 'rEspiras',
    dataType: 'Float',
    comment: 'Número de espiras',
    mappingMin: 0,
    mappingMax: 10000,
    isUnconfigured: false,
    suggestedOptions: null,
    suggestedBooleanLabels: null,
    ...overrides,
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

async function renderRow(input: RecipeTemplateVariable, errors?: Record<string, string>) {
  const variableChange = vi.fn();
  await render(RecipeTemplateVariableRowComponent, {
    inputs: { variable: input, errors },
    on: { variableChange },
  });
  return {
    variableChange,
    last: () => variableChange.mock.lastCall?.[0] as RecipeTemplateVariable,
  };
}

describe('RecipeTemplateVariableRowComponent (docs/specs/26-receta-base.md)', () => {
  it('muestra el nombre, el tipo, la descripción y el modo elegido', async () => {
    await renderRow(variable({}, { label: 'Espiras' }));

    expect(screen.getByRole('heading', { name: /Espiras/ })).toHaveTextContent('rEspiras');
    expect(screen.getByText('Decimal (Float)')).toBeInTheDocument();
    expect(screen.getByText('Número de espiras')).toBeInTheDocument();
    const modes = screen.getByRole('group', { name: 'Modo de Espiras' });
    expect(within(modes).getByRole('radio', { name: 'Editable' })).toBeChecked();
  });

  it('cambiar a fija emite la variable con el valor por defecto como valor fijo', async () => {
    const { last } = await renderRow(variable({}, { defaultValue: 120 }));

    await userEvent.click(screen.getByRole('radio', { name: 'Fija y oculta' }));

    expect(last().config).toMatchObject({ mode: 'FIXED_HIDDEN', fixedValue: 120 });
  });

  it('una fija muestra su valor fijo y emite los cambios', async () => {
    const { last } = await renderRow(variable({}, { mode: 'FIXED_HIDDEN', fixedValue: null }), {
      fixedValue: 'Un valor fijo es obligatorio.',
    });

    const fixed = screen.getByRole('spinbutton', { name: 'Valor fijo' });
    expect(fixed).toHaveAccessibleDescription(/Un valor fijo es obligatorio./);
    await userEvent.type(fixed, '7');

    expect(last().config.fixedValue).toBe(7);
    // Una fija oculta no tiene más ajustes.
    expect(screen.queryByRole('button', { name: /más ajustes/ })).not.toBeInTheDocument();
  });

  it('las variables nuevas se señalan como sin configurar', async () => {
    await renderRow(variable({ isUnconfigured: true }, { mode: 'HIDDEN' }));

    expect(screen.getByText('Sin configurar')).toBeInTheDocument();
  });

  it('al desplegar solo enseña los ajustes que aplican a su tipo y modo', async () => {
    const { last } = await renderRow(variable());

    const toggle = screen.getByRole('button', { name: /más ajustes/ });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await userEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');

    expect(screen.getByLabelText('Nombre visible')).toHaveAttribute('placeholder', 'rEspiras');
    expect(screen.getByLabelText('Unidad')).toBeInTheDocument();
    expect(screen.getByLabelText('Decimales')).toBeInTheDocument();
    expect(screen.getByLabelText('Mínimo')).toHaveAccessibleDescription(
      'Límites del mapeo: 0 a 10000. El rango de la receta debe quedar dentro.',
    );
    expect(screen.queryByText('Lista de opciones')).not.toBeInTheDocument();
    expect(screen.queryByText('Textos del interruptor')).not.toBeInTheDocument();

    await userEvent.type(screen.getByLabelText('Máximo'), '5');
    expect(last().config.max).toBe(5);
  });

  it('un Boolean ofrece los textos del interruptor y la sugerencia de la descripción', async () => {
    const { last } = await renderRow(
      variable({
        signalVariableName: 'xSentido',
        dataType: 'Boolean',
        suggestedBooleanLabels: { falseLabel: 'Horario', trueLabel: 'Antihorario' },
      }),
    );
    expect(screen.getByText('Sugerencia')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: /más ajustes/ }));
    await userEvent.click(
      screen.getByRole('button', { name: 'Usar «Horario / Antihorario» de la descripción' }),
    );

    expect(last().config.booleanLabels).toEqual({
      falseLabel: 'Horario',
      trueLabel: 'Antihorario',
    });
    expect(screen.queryByLabelText('Unidad')).not.toBeInTheDocument();
  });

  it('un entero gestiona su lista de opciones', async () => {
    const options = [
      { value: 0, label: 'Continuar' },
      { value: 1, label: 'Parar' },
    ];
    const { last } = await renderRow(
      variable({ signalVariableName: 'iModo', dataType: 'Int16', suggestedOptions: options }),
    );
    await userEvent.click(screen.getByRole('button', { name: /más ajustes/ }));

    await userEvent.click(
      screen.getByRole('button', { name: /Usar las opciones de la descripción/ }),
    );
    expect(last().config.options).toEqual(options);
  });

  it('edita, añade y quita opciones', async () => {
    const { last } = await renderRow(
      variable(
        { signalVariableName: 'iModo', dataType: 'Int16' },
        { options: [{ value: 0, label: 'A' }] },
      ),
      { options: 'Añade al menos 2 opciones o quita la lista.' },
    );
    await userEvent.click(screen.getByRole('button', { name: /más ajustes/ }));

    expect(screen.getByRole('alert')).toHaveTextContent('Añade al menos 2 opciones');
    await userEvent.click(screen.getByRole('button', { name: 'Añadir opción' }));
    expect(last().config.options).toEqual([
      { value: 0, label: 'A' },
      { value: 1, label: '' },
    ]);

    await userEvent.type(screen.getByLabelText('Texto de la opción 1'), 'x');
    expect(last().config.options?.[0].label).toBe('Ax');

    await userEvent.click(screen.getByRole('button', { name: 'Quitar la opción 1' }));
    expect(last().config.options).toBeNull();
  });

  it('cuenta los errores de los ajustes plegados', async () => {
    await renderRow(variable(), { min: 'Fuera del rango que admite el tipo.' });

    expect(screen.getByRole('button', { name: /1 error/ })).toBeInTheDocument();
  });
});

describe('RecipeTemplateVariableRowComponent (docs/specs/27-dimensiones-subrecetas.md)', () => {
  const tipo = variable(
    { signalVariableName: 'iTipo', dataType: 'Int16' },
    {
      label: 'Tipo',
      options: [
        { value: 0, label: 'A' },
        { value: 2, label: 'C' },
      ],
    },
  );

  async function renderFull(input: RecipeTemplateVariable, selected = false) {
    const variableChange = vi.fn();
    const selectionToggle = vi.fn();
    await render(RecipeTemplateVariableRowComponent, {
      inputs: {
        variable: input,
        candidates: [tipo],
        allVariables: [tipo, input],
        dimensionNames: { [2]: 'Bobinado' },
        selected,
      },
      on: { variableChange, selectionToggle },
    });
    return {
      selectionToggle,
      last: () => variableChange.mock.lastCall?.[0] as RecipeTemplateVariable,
    };
  }

  it('la casilla de selección avisa con o sin Mayúsculas', async () => {
    const user = userEvent.setup();
    const { selectionToggle } = await renderFull(variable({}, { label: 'Espiras' }), true);

    const checkbox = screen.getByRole('checkbox', { name: 'Seleccionar Espiras' });
    expect(checkbox).toBeChecked();
    await user.click(checkbox);
    expect(selectionToggle).toHaveBeenLastCalledWith({ shiftKey: false });
    await user.keyboard('{Shift>}');
    await user.click(checkbox);
    await user.keyboard('{/Shift}');
    expect(selectionToggle).toHaveBeenLastCalledWith({ shiftKey: true });
  });

  it('el selector de dimensión nombra las dimensiones y emite el cambio', async () => {
    const { last } = await renderFull(variable());

    const select = screen.getByRole('combobox', { name: 'Dimensión' });
    expect(select).toHaveTextContent('1 · Receta');
    expect(select).toHaveTextContent('2 · Bobinado');
    await userEvent.selectOptions(select, '3');

    expect(last().config.dimension).toBe(3);
  });

  it('solo los enteros visibles fuera de la dimensión 4 pueden repetir la siguiente', async () => {
    const { last } = await renderFull(
      variable({ signalVariableName: 'iNum', dataType: 'Int16' }, { label: 'Bobinados' }),
    );
    await userEvent.click(screen.getByRole('button', { name: /Nombre, ayuda, condiciones/ }));

    const repeat = screen.getByRole('checkbox', { name: 'Repite la dimensión 2' });
    expect(repeat).toHaveAccessibleDescription(/Necesita mínimo y máximo, entre 1 y 50/);
    await userEvent.click(repeat);
    expect(last().config.repeatsDimension).toBe(true);
  });

  it('un decimal no puede ser variable de bucle', async () => {
    await renderFull(variable());
    await userEvent.click(screen.getByRole('button', { name: /Nombre, ayuda, condiciones/ }));

    expect(screen.queryByRole('checkbox', { name: /Repite la dimensión/ })).toBeNull();
  });

  it('añadir una condición propone el valor por defecto como valor cuando está oculta', async () => {
    const { last } = await renderFull(variable({}, { defaultValue: 120, dimension: 2 }));
    await userEvent.click(screen.getByRole('button', { name: /Nombre, ayuda, condiciones/ }));

    await userEvent.click(screen.getByRole('button', { name: 'Añadir condición' }));

    expect(last().config).toMatchObject({
      conditionGroups: [
        { conditions: [{ signalVariableName: 'iTipo', operator: 'EQUALS', value: 0 }] },
      ],
      valueWhenHidden: 120,
    });
  });

  it('con condiciones muestra «Valor cuando está oculta» y los errores de cada condición', async () => {
    const variableChange = vi.fn();
    await render(RecipeTemplateVariableRowComponent, {
      inputs: {
        variable: variable(
          {},
          {
            conditionGroups: [
              { conditions: [{ signalVariableName: 'iTipo', operator: 'EQUALS', value: 2 }] },
            ],
            valueWhenHidden: null,
          },
        ),
        candidates: [tipo],
        allVariables: [tipo],
        errors: { valueWhenHidden: 'Con condiciones, este valor es obligatorio.' },
        conditionErrors: { ['0.0']: 'Esa variable está en una dimensión posterior.' },
      },
      on: { variableChange },
    });
    const toggle = screen.getByRole('button', { name: /Nombre, ayuda, condiciones/ });
    expect(toggle).toHaveTextContent('2 errores');
    await userEvent.click(toggle);

    expect(
      screen.getByRole('spinbutton', { name: 'Valor cuando está oculta' }),
    ).toHaveAccessibleDescription(/Con condiciones, este valor es obligatorio/);
    expect(screen.getByText('Esa variable está en una dimensión posterior.')).toBeInTheDocument();
    expect(screen.getByText(/Se ve si Tipo/)).toBeInTheDocument();
  });
});
