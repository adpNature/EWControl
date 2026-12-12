import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { render, screen, within } from '@testing-library/angular';
import userEvent from '@testing-library/user-event';
import { of, throwError } from 'rxjs';
import { RecipeTemplateApiService } from '../../../recipes/adapters/recipe-template-api.service';
import {
  RecipeTemplate,
  RecipeTemplateVariable,
  RecipeVariableConfig,
} from '../../../recipes/entities/recipe-template.model';
import { ToastService } from '../../../shared/ui/toast/toast.service';
import { RecipeTemplatePage } from './recipe-template-page';

function variable(
  name: string,
  dataType: string,
  config: Partial<RecipeVariableConfig> = {},
  extra: Partial<RecipeTemplateVariable> = {},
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
    ...extra,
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

function template(overrides: Partial<RecipeTemplate> = {}): RecipeTemplate {
  return {
    category: { id: 'cat', name: 'Programación para la receta' },
    isDefault: false,
    version: 4,
    updatedAt: '2026-11-14T10:00:00Z',
    updatedByEmail: 'demo@ewcontrol.local',
    variables: [
      variable('rEspiras', 'Float', { label: 'Espiras' }, { mappingMin: 0, mappingMax: 1000 }),
      variable('xSentido', 'Boolean', { mode: 'FIXED_HIDDEN', fixedValue: true }),
      variable('rNueva', 'Float', { mode: 'HIDDEN' }, { isUnconfigured: true }),
    ],
    dimensions: [],
    layouts: [
      {
        dimension: 1,
        rows: [
          { items: [{ type: 'TITLE', span: 12, text: 'Bobinado' }] },
          { items: [{ type: 'VARIABLE', span: 6, signalVariableName: 'rEspiras' }] },
        ],
      },
    ],
    removedVariables: [],
    staleConfig: [],
    excludedCount: 0,
    ...overrides,
  };
}

const NO_IMPACT = {
  recipesBecomingIncomplete: 0,
  activeRecipeBecomingIncomplete: null,
  examples: [],
};

describe('RecipeTemplatePage (docs/specs/26-receta-base.md)', () => {
  let api: Record<string, ReturnType<typeof vi.fn>>;
  let toasts: { show: ReturnType<typeof vi.fn> };

  beforeEach(() => {
    api = {
      get: vi.fn().mockReturnValue(of(template())),
      impact: vi.fn().mockReturnValue(of(NO_IMPACT)),
      save: vi.fn().mockReturnValue(of(template({ version: 5 }))),
    };
    toasts = { show: vi.fn() };
  });

  async function renderPage() {
    const result = await render(RecipeTemplatePage, {
      providers: [
        provideRouter([]),
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: RecipeTemplateApiService, useValue: api },
        { provide: ToastService, useValue: toasts },
        {
          provide: ActivatedRoute,
          useValue: { snapshot: { paramMap: convertToParamMap({ machineId: 'machine-1' }) } },
        },
      ],
    });
    await screen.findByRole('tablist');
    return result;
  }

  it('resume los modos, avisa de las variables nuevas y enseña la última modificación', async () => {
    await renderPage();

    const summary = screen.getByRole('list', { name: 'Resumen de la receta base' });
    expect(within(summary).getByText('Editable').closest('li')).toHaveTextContent('1 Editable');
    expect(within(summary).getByText('Oculta').closest('li')).toHaveTextContent('1 Oculta');
    expect(screen.getByText(/Hay 1 variable nueva sin configurar/)).toBeInTheDocument();
    expect(screen.getByText(/demo@ewcontrol.local/)).toBeInTheDocument();
  });

  it('avisa si usa la receta base por defecto, de las eliminadas y de lo que ya no vale', async () => {
    api['get'].mockReturnValue(
      of(
        template({
          isDefault: true,
          removedVariables: ['xBorrada'],
          staleConfig: [
            { signalVariableName: 'xSentido', field: 'fixedValue', reason: 'INVALID_FIXED_VALUE' },
          ],
        }),
      ),
    );
    await renderPage();

    expect(screen.getByText(/usa la receta base por defecto/)).toBeInTheDocument();
    expect(screen.getByText(/se quitarán al guardar: xBorrada/)).toBeInTheDocument();
    expect(screen.getByText(/el valor fijo ya no es válido/)).toBeInTheDocument();
  });

  it('las pestañas se recorren con las flechas del teclado', async () => {
    await renderPage();

    const variables = screen.getByRole('tab', { name: 'Variables' });
    expect(variables).toHaveAttribute('aria-selected', 'true');
    variables.focus();
    await userEvent.keyboard('{ArrowRight}');

    expect(screen.getByRole('tab', { name: 'Disposición' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    expect(screen.getByRole('tabpanel', { name: 'Disposición' })).toBeInTheDocument();
    await userEvent.keyboard('{End}');
    expect(screen.getByRole('tab', { name: 'Vista previa' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    await userEvent.keyboard('{Home}');
    expect(screen.getByRole('tab', { name: 'Variables' })).toHaveAttribute('aria-selected', 'true');
  });

  it('filtra por texto y por modo, y «Ver solo las nuevas» deja solo las sin configurar', async () => {
    await renderPage();

    await userEvent.type(screen.getByLabelText('Buscar una variable'), 'espir');
    expect(screen.getByText('1 de 3 variables')).toBeInTheDocument();
    await userEvent.clear(screen.getByLabelText('Buscar una variable'));

    await userEvent.click(screen.getByRole('button', { name: 'Ver solo las nuevas' }));
    expect(screen.getAllByRole('article')).toHaveLength(1);
    expect(screen.getByRole('heading', { name: 'rNueva' })).toBeInTheDocument();
  });

  it('hacer visible una variable la coloca en la disposición, y ocultarla la quita', async () => {
    await renderPage();

    const nueva = screen.getByRole('article', { name: 'rNueva' });
    await userEvent.click(within(nueva).getByRole('radio', { name: 'Editable' }));
    const espiras = screen.getByRole('article', { name: /Espiras/ });
    await userEvent.click(within(espiras).getByRole('radio', { name: 'Oculta' }));

    await userEvent.click(screen.getByRole('tab', { name: 'Disposición' }));
    expect(screen.getByText('rNueva')).toBeInTheDocument();
    expect(screen.queryByText('Espiras')).not.toBeInTheDocument();
  });

  it('la vista previa pinta el formulario y cambia de dispositivo', async () => {
    const { container } = await renderPage();

    await userEvent.click(screen.getByRole('tab', { name: 'Vista previa' }));

    expect(screen.getByRole('heading', { name: 'Bobinado' })).toBeInTheDocument();
    expect(screen.getByRole('spinbutton', { name: 'Espiras' })).toBeInTheDocument();
    expect(screen.getByText(/2 variables no aparecen/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('radio', { name: 'Móvil' }));
    expect(container.querySelector('.recipe-layout')).toHaveClass('recipe-layout--mobile');
  });

  it('guarda directamente si no deja recetas incompletas', async () => {
    const { fixture } = await renderPage();
    const espiras = screen.getByRole('article', { name: /Espiras/ });
    await userEvent.click(within(espiras).getByRole('radio', { name: 'Fija y visible' }));
    await userEvent.type(within(espiras).getByRole('spinbutton', { name: 'Valor fijo' }), '12');
    expect(fixture.componentInstance.hasUnsavedChanges()).toBe(true);

    await userEvent.click(screen.getByRole('button', { name: 'Guardar receta base' }));

    expect(api['impact']).toHaveBeenCalled();
    expect(api['save']).toHaveBeenCalledWith(
      'machine-1',
      expect.objectContaining({
        version: 4,
        variables: expect.arrayContaining([
          expect.objectContaining({
            signalVariableName: 'rEspiras',
            mode: 'FIXED_VISIBLE',
            fixedValue: 12,
          }),
        ]),
      }),
    );
    expect(toasts.show).toHaveBeenCalledWith({ type: 'success', message: 'Receta base guardada.' });
    expect(fixture.componentInstance.hasUnsavedChanges()).toBe(false);
  });

  it('si deja recetas incompletas pide confirmación antes de guardar', async () => {
    api['impact'].mockReturnValue(
      of({
        recipesBecomingIncomplete: 2,
        activeRecipeBecomingIncomplete: { id: 'r', title: 'Bobina 120' },
        examples: ['Bobina 120', 'Bobina 80'],
      }),
    );
    await renderPage();

    await userEvent.click(screen.getByRole('button', { name: 'Guardar receta base' }));
    const dialog = screen.getByRole('alertdialog');
    expect(dialog).toHaveTextContent('Este cambio deja 2 recetas incompletas');
    expect(dialog).toHaveTextContent('«Bobina 120»');
    expect(api['save']).not.toHaveBeenCalled();

    await userEvent.click(within(dialog).getByRole('button', { name: 'Guardar igualmente' }));
    expect(api['save']).toHaveBeenCalled();
  });

  it('valida en el cliente, abre la pestaña con errores y no llama a la API', async () => {
    await renderPage();
    const espiras = screen.getByRole('article', { name: /Espiras/ });
    await userEvent.click(within(espiras).getByRole('radio', { name: 'Fija y oculta' }));

    await userEvent.click(screen.getByRole('button', { name: 'Guardar receta base' }));

    expect(api['impact']).not.toHaveBeenCalled();
    expect(screen.getByRole('tab', { name: /Variables/ })).toHaveTextContent('1');
    expect(
      within(espiras).getByRole('spinbutton', { name: 'Valor fijo' }),
    ).toHaveAccessibleDescription(/Un valor fijo es obligatorio/);
  });

  it('marca los errores del Backend en su sitio', async () => {
    api['impact'].mockReturnValue(
      throwError(() => ({
        status: 400,
        code: 'INVALID_RECIPE_TEMPLATE',
        message: '',
        details: [{ row: 0, item: 0, reason: 'TEXT_REQUIRED' }],
      })),
    );
    await renderPage();

    await userEvent.click(screen.getByRole('button', { name: 'Guardar receta base' }));

    expect(screen.getByRole('tab', { name: /Disposición/ })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    expect(screen.getByText('Escribe el texto.')).toBeInTheDocument();
    expect(screen.getByText('Revisa los ajustes marcados.')).toBeInTheDocument();
  });

  it('una edición simultánea ofrece recargar o seguir editando', async () => {
    api['save'].mockReturnValue(
      throwError(() => ({ status: 409, code: 'RECIPE_TEMPLATE_MODIFIED', message: '' })),
    );
    await renderPage();

    await userEvent.click(screen.getByRole('button', { name: 'Guardar receta base' }));
    const dialog = screen.getByRole('alertdialog');
    expect(dialog).toHaveTextContent('Otra persona ha guardado cambios');

    await userEvent.click(within(dialog).getByRole('button', { name: 'Recargar la receta base' }));
    expect(api['get']).toHaveBeenCalledTimes(2);
  });

  it('sin variables de receta remite a las categorías', async () => {
    api['get'].mockReturnValue(of(template({ category: null, variables: [] })));
    await render(RecipeTemplatePage, {
      providers: [
        provideRouter([]),
        { provide: RecipeTemplateApiService, useValue: api },
        { provide: ToastService, useValue: toasts },
        {
          provide: ActivatedRoute,
          useValue: { snapshot: { paramMap: convertToParamMap({ machineId: 'machine-1' }) } },
        },
      ],
    });

    expect(
      await screen.findByRole('link', { name: 'Ir a las categorías de variables' }),
    ).toHaveAttribute('href', '/config/machines/machine-1/variable-categories');
    expect(screen.queryByRole('tablist')).not.toBeInTheDocument();
  });

  it('un error al cargar se muestra', async () => {
    api['get'].mockReturnValue(
      throwError(() => ({ status: 404, code: 'MACHINE_NOT_FOUND', message: '' })),
    );
    await render(RecipeTemplatePage, {
      providers: [
        provideRouter([]),
        { provide: RecipeTemplateApiService, useValue: api },
        { provide: ToastService, useValue: toasts },
        {
          provide: ActivatedRoute,
          useValue: { snapshot: { paramMap: convertToParamMap({ machineId: 'machine-1' }) } },
        },
      ],
    });

    expect(await screen.findByRole('alert')).toHaveTextContent('La máquina no existe.');
  });
});

describe('RecipeTemplatePage con dimensiones (docs/specs/27-dimensiones-subrecetas.md)', () => {
  let api: Record<string, ReturnType<typeof vi.fn>>;
  let toasts: { show: ReturnType<typeof vi.fn> };

  const item = (name: string) => ({ type: 'VARIABLE' as const, span: 6, signalVariableName: name });

  function dimensionsTemplate(): RecipeTemplate {
    return template({
      variables: [
        variable('iNumBobinados', 'Int16', {
          label: 'Bobinados',
          min: 1,
          max: 10,
          repeatsDimension: true,
        }),
        variable('iTipo', 'Int16', {
          label: 'Tipo',
          options: [
            { value: 0, label: 'A' },
            { value: 2, label: 'C' },
          ],
        }),
        variable('rEspiras', 'Float', { label: 'Espiras', dimension: 2 }),
        variable('rTope', 'Float', { label: 'Tope', dimension: 2 }),
        variable('xPiramidal', 'Boolean', { label: 'Piramidal' }),
      ],
      dimensions: [{ number: 2, name: 'Bobinado', titleVariable: null }],
      layouts: [
        {
          dimension: 1,
          rows: [
            { items: [item('iNumBobinados'), item('iTipo')] },
            { items: [item('xPiramidal')] },
          ],
        },
        { dimension: 2, rows: [{ items: [item('rEspiras'), item('rTope')] }] },
      ],
    });
  }

  beforeEach(() => {
    api = {
      get: vi.fn().mockReturnValue(of(dimensionsTemplate())),
      impact: vi.fn().mockReturnValue(of(NO_IMPACT)),
      save: vi.fn().mockReturnValue(of(dimensionsTemplate())),
    };
    toasts = { show: vi.fn() };
  });

  async function renderPage() {
    const result = await render(RecipeTemplatePage, {
      providers: [
        provideRouter([]),
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: RecipeTemplateApiService, useValue: api },
        { provide: ToastService, useValue: toasts },
        {
          provide: ActivatedRoute,
          useValue: { snapshot: { paramMap: convertToParamMap({ machineId: 'machine-1' }) } },
        },
      ],
    });
    await screen.findByRole('tablist');
    return result;
  }

  it('cuenta las variables por dimensión y filtra por dimensión', async () => {
    await renderPage();

    const summary = screen.getByRole('list', { name: 'Resumen de la receta base' });
    expect(summary).toHaveTextContent('3 en la receta');
    expect(summary).toHaveTextContent('2 en Dimensión 2 · Bobinado');
    await userEvent.selectOptions(
      screen.getByRole('combobox', { name: 'Filtrar por dimensión' }),
      '2',
    );
    expect(screen.getAllByRole('article')).toHaveLength(2);
  });

  it('selecciona por rango con Mayúsculas y la casilla de la cabecera queda a medias', async () => {
    await renderPage();
    const user = userEvent.setup();

    await user.click(screen.getByRole('checkbox', { name: 'Seleccionar Bobinados' }));
    await user.keyboard('{Shift>}');
    await user.click(screen.getByRole('checkbox', { name: 'Seleccionar Espiras' }));
    await user.keyboard('{/Shift}');

    expect(screen.getByRole('heading', { name: '3 seleccionadas' })).toBeInTheDocument();
    const header = screen.getByRole('checkbox', { name: 'Seleccionar las 5 que se muestran' });
    expect(header).toBePartiallyChecked();

    await userEvent.click(header);
    expect(screen.getByRole('heading', { name: '5 seleccionadas' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Quitar selección' }));
    expect(screen.queryByRole('heading', { name: /seleccionadas/ })).not.toBeInTheDocument();
  });

  it('la barra va en el pie fijo, solo en «Variables», y la selección sobrevive al cambiar de pestaña', async () => {
    await renderPage();
    await userEvent.click(screen.getByRole('checkbox', { name: 'Seleccionar Piramidal' }));

    const heading = screen.getByRole('heading', { name: '1 seleccionada' });
    // Dentro del pie que queda fijo abajo: con 50 variables, la barra al final
    // de la lista no se ve al marcar una de arriba.
    expect(heading.closest('footer')).toHaveClass('template-page__footer--selecting');

    await userEvent.click(screen.getByRole('tab', { name: 'Disposición' }));
    expect(screen.queryByRole('heading', { name: /seleccionada/ })).not.toBeInTheDocument();
    expect(document.querySelector('footer')).not.toHaveClass('template-page__footer--selecting');

    await userEvent.click(screen.getByRole('tab', { name: 'Variables' }));
    expect(screen.getByRole('heading', { name: '1 seleccionada' })).toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: 'Seleccionar Piramidal' })).toBeChecked();
  });

  it('pasa en bloque a otra dimensión, la mueve de cuadrícula y se puede deshacer', async () => {
    const { fixture, container } = await renderPage();
    const piramidal = () => screen.getByRole('article', { name: /Piramidal/ });
    const editor = () => container.querySelector('app-recipe-layout-editor') as HTMLElement;

    await userEvent.click(screen.getByRole('checkbox', { name: 'Seleccionar Piramidal' }));
    await userEvent.click(screen.getByRole('button', { name: 'Dimensión' }));
    await userEvent.selectOptions(
      screen.getByRole('combobox', { name: 'Pasar las seleccionadas a' }),
      '2',
    );
    await userEvent.click(screen.getByRole('button', { name: 'Aplicar' }));

    expect(within(piramidal()).getByRole('combobox', { name: 'Dimensión' })).toHaveValue('2');
    expect(toasts.show).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'success',
        message: 'Pasar a 2 · Bobinado. Aplicado a la variable seleccionada.',
        action: expect.objectContaining({ label: 'Deshacer' }),
      }),
    );

    await userEvent.click(screen.getByRole('tab', { name: 'Disposición' }));
    await userEvent.click(screen.getByRole('radio', { name: 'Dimensión 2 · Bobinado' }));
    expect(within(editor()).getByText('Piramidal')).toBeInTheDocument();

    toasts.show.mock.calls[0][0].action.run();
    fixture.detectChanges();
    await fixture.whenStable();
    expect(within(editor()).queryByText('Piramidal')).not.toBeInTheDocument();
  });

  it('marcar otra variable de bucle desmarca la anterior con un aviso', async () => {
    await renderPage();
    const tipo = screen.getByRole('article', { name: /Tipo/ });

    await userEvent.click(within(tipo).getByRole('button', { name: /Nombre, ayuda, condiciones/ }));
    await userEvent.click(within(tipo).getByRole('checkbox', { name: 'Repite la dimensión 2' }));

    expect(toasts.show).toHaveBeenCalledWith({
      type: 'info',
      message: '«Bobinados» ya no repite la dimensión 2: ahora la repite «Tipo».',
    });
  });

  it('una condición se edita con su resumen y exige el valor cuando está oculta', async () => {
    await renderPage();
    const espiras = screen.getByRole('article', { name: /Espiras/ });
    await userEvent.click(
      within(espiras).getByRole('button', { name: /Nombre, ayuda, condiciones/ }),
    );

    await userEvent.click(within(espiras).getByRole('button', { name: 'Añadir condición' }));
    await userEvent.selectOptions(
      within(espiras).getByRole('combobox', { name: 'Variable' }),
      'iTipo',
    );
    await userEvent.selectOptions(within(espiras).getByRole('combobox', { name: 'Valor' }), '2');
    expect(within(espiras).getByText(/^Se ve si Tipo/)).toHaveTextContent('C');
    expect(within(espiras).getByRole('group', { name: 'Alternativa 1' })).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Guardar receta base' }));
    expect(api['impact']).not.toHaveBeenCalled();
    const whenHidden = within(espiras).getByRole('spinbutton', {
      name: 'Valor cuando está oculta',
    });
    expect(whenHidden).toHaveAccessibleDescription(/Con condiciones, este valor es obligatorio/);

    await userEvent.type(whenHidden, '0');
    await userEvent.click(screen.getByRole('button', { name: 'Guardar receta base' }));
    expect(api['save']).toHaveBeenCalledWith(
      'machine-1',
      expect.objectContaining({
        variables: expect.arrayContaining([
          expect.objectContaining({
            signalVariableName: 'rEspiras',
            conditionGroups: [
              { conditions: [{ signalVariableName: 'iTipo', operator: 'EQUALS', value: 2 }] },
            ],
            valueWhenHidden: 0,
          }),
        ]),
      }),
    );
  });

  it('en «Disposición» se nombra la subreceta, se elige su título y se envía al guardar', async () => {
    await renderPage();
    await userEvent.click(screen.getByRole('tab', { name: 'Disposición' }));
    await userEvent.click(screen.getByRole('radio', { name: 'Dimensión 2 · Bobinado' }));

    const name = screen.getByRole('textbox', { name: 'Nombre de la subreceta' });
    await userEvent.clear(name);
    await userEvent.type(name, 'Capa');
    await userEvent.selectOptions(
      screen.getByRole('combobox', { name: 'Variable para el título' }),
      'rTope',
    );
    expect(screen.getByRole('radio', { name: 'Dimensión 2 · Capa' })).toBeChecked();

    await userEvent.click(screen.getByRole('button', { name: 'Guardar receta base' }));
    expect(api['save']).toHaveBeenCalledWith(
      'machine-1',
      expect.objectContaining({
        dimensions: [{ number: 2, name: 'Capa', titleVariable: 'rTope' }],
        layouts: [
          expect.objectContaining({ dimension: 1 }),
          expect.objectContaining({ dimension: 2 }),
        ],
      }),
    );
  });

  it('la vista previa enseña dos bobinados de ejemplo', async () => {
    await renderPage();
    await userEvent.click(screen.getByRole('tab', { name: 'Vista previa' }));

    expect(screen.getByRole('navigation', { name: 'Bobinados' })).toHaveTextContent(
      'Bobinado 1 de 2',
    );
    expect(screen.getByRole('spinbutton', { name: 'Espiras' })).toBeInTheDocument();
  });
});
