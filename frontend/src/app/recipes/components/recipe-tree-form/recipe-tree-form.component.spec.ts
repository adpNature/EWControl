import { render, screen } from '@testing-library/angular';
import userEvent from '@testing-library/user-event';
import { RecipeVariable, RecipeVariableSet } from '../../entities/recipe.model';
import { draftFromRecipe, flattenTree, toFormModel } from '../../use-cases/recipe-tree';
import { RecipeTreeFormComponent, TreeValueChange } from './recipe-tree-form.component';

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

const SET: RecipeVariableSet = {
  category: null,
  excludedCount: 0,
  variables: [
    variable('iNumBobinados', 'Int16', {
      label: 'Bobinados',
      min: 1,
      max: 10,
      defaultValue: 3,
      repeatsDimension: true,
    }),
    variable('sNombreBobinado', 'String', { label: 'Nombre', dimension: 2 }),
    variable('xPiramidal', 'Boolean', { label: 'Piramidal', dimension: 2 }),
    variable('rTramo', 'Float', {
      label: 'Tramo',
      dimension: 2,
      conditionGroups: [
        { conditions: [{ signalVariableName: 'xPiramidal', operator: 'EQUALS', value: true }] },
      ],
    }),
  ],
  dimensions: [
    { number: 1, name: null, titleVariable: null, repeatVariable: 'iNumBobinados' },
    { number: 2, name: 'Bobinado', titleVariable: 'sNombreBobinado', repeatVariable: null },
  ],
  layouts: [],
};

async function renderTree(options: { filter?: string; extra?: number } = {}) {
  const model = toFormModel(SET);
  let root = draftFromRecipe(model, null);
  if (options.extra) {
    root = { ...root, values: { ...root.values, iNumBobinados: 3 - options.extra } };
  }
  const valueChange = vi.fn();
  const copyPrevious = vi.fn();
  const trimRequest = vi.fn();
  await render(RecipeTreeFormComponent, {
    inputs: { model, states: flattenTree(model, root), filter: options.filter ?? '' },
    on: { valueChange, copyPrevious, trimRequest },
  });
  return { valueChange, copyPrevious, trimRequest };
}

describe('RecipeTreeFormComponent (docs/specs/27-dimensiones-subrecetas.md)', () => {
  it('pinta una subreceta por nivel, oculta las variables cuya condición no se cumple y emite rutas', async () => {
    const { valueChange } = await renderTree();

    expect(screen.getByRole('region', { name: 'Bobinados' })).toBeInTheDocument();
    expect(screen.getAllByRole('textbox', { name: 'Nombre' })).toHaveLength(1);
    expect(screen.queryByRole('spinbutton', { name: 'Tramo' })).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Siguiente' }));
    await vi.waitFor(() =>
      expect(screen.getByRole('heading', { name: 'Bobinado 2' })).toHaveFocus(),
    );
    await userEvent.click(screen.getByRole('switch', { name: /Piramidal/ }));

    const change = valueChange.mock.lastCall?.[0] as TreeValueChange;
    expect(change.path).toEqual([1]);
    expect(change.variable.signalVariableName).toBe('xPiramidal');
    expect(change.value).toBe(true);
  });

  it('«Copiar de la anterior» emite la ruta de la página', async () => {
    const { copyPrevious } = await renderTree();

    expect(screen.queryByRole('button', { name: 'Copiar de la anterior' })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Siguiente' }));
    await userEvent.click(screen.getByRole('button', { name: 'Copiar de la anterior' }));

    expect(copyPrevious).toHaveBeenCalledWith([1]);
  });

  it('avisa si hay más subrecetas de las que pide el bucle y ofrece descartarlas', async () => {
    const { trimRequest } = await renderTree({ extra: 1 });

    expect(screen.getByText(/Hay 3 y «Bobinados» pide 2/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Descartar la última' }));

    expect(trimRequest).toHaveBeenCalledWith({ path: [], count: 2 });
  });

  it('con filtro lista las variables que coinciden con la subreceta a la que pertenecen', async () => {
    await renderTree({ filter: 'nombre' });

    expect(screen.queryByRole('region', { name: 'Bobinados' })).not.toBeInTheDocument();
    expect(screen.getAllByRole('textbox', { name: 'Nombre' })).toHaveLength(3);
    expect(screen.getByText(/^Bobinado 2/)).toBeInTheDocument();
  });
});
