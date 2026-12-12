import { APIRequestContext, Page, expect, test } from '@playwright/test';
import {
  SEED_OPERADOR_EMAIL,
  SEED_OPERADOR_PASSWORD,
  SEED_USER_EMAIL,
  SEED_USER_PASSWORD,
} from '../../../backend/src/use-cases/seed-demo-environment/seed-demo-environment.config';

// docs/specs/26-receta-base.md, "Pruebas": un AdminCliente configura la receta
// base desde la UI (oculta una variable, fija otra visible, añade un título y
// pone dos variables al 50 %) y un Operador crea una receta con ese formulario.
// Como en recipes.spec.ts, la Machine se prepara por API sin conexión con el PLC.

const ROOT = 'ns=4;s=|var|PLC.Application.GVL_HMI';
const HASH = '#'.repeat(20);
const STAR = '*'.repeat(20);
const GVL_CSV = [
  'Type,Name,Address,DataType,InitValue,Comment,Attribute',
  `VAR_GLOBAL,rEspiras,,REAL,,"${HASH}\n PAGINA PROGRAMACION RECETA \n${HASH}\n${STAR}\n PROGRAMACION PARA LA RECETA \n${STAR}",`,
  'VAR_GLOBAL,xSentidoCabezal,,BOOL,,"2 opciones: 0 - Horario / 1 - Antihorario",',
  'VAR_GLOBAL,rVelocidad,,REAL,,,',
].join('\n');

function mapping(name: string, dataType: string) {
  return { nodeId: `${ROOT}.${name}`, signalVariableName: name, dataType };
}

async function apiLogin(request: APIRequestContext, email: string, password: string) {
  const response = await request.post('/api/v1/auth/login', { data: { email, password } });
  expect(response.ok()).toBe(true);
  const { accessToken } = (await response.json()) as { accessToken: string };
  // Nombre de cabecera HTTP: no sigue el camelCase del código.
  return { ['Authorization']: `Bearer ${accessToken}` };
}

async function uiLogin(page: Page, email: string, password: string) {
  await page.goto('/login');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Contraseña').fill(password);
  await page.getByRole('button', { name: 'Entrar' }).click();
  await expect(page).toHaveURL(/\/dashboard/);
}

test.describe('Receta base', () => {
  let machineName: string;

  test.beforeAll(async ({ request }) => {
    const headers = await apiLogin(request, SEED_USER_EMAIL, SEED_USER_PASSWORD);
    machineName = `E2E receta base ${Date.now()}`;
    const created = await request.post('/api/v1/machines', {
      headers,
      data: { name: machineName },
    });
    expect(created.ok()).toBe(true);
    const { id: machineId } = (await created.json()) as { id: string };

    const connection = await request.put(`/api/v1/machines/${machineId}/connection`, {
      headers,
      data: {
        providerType: 'OpcUa',
        connectionConfig: {
          endpointUrl: 'opc.tcp://127.0.0.1:4999',
          securityMode: 'None',
          securityPolicy: 'None',
          authMode: 'Anonymous',
          timeoutMs: 1000,
          samplingIntervalMs: 1000,
          nodeMapping: [
            mapping('rEspiras', 'Float'),
            mapping('xSentidoCabezal', 'Boolean'),
            mapping('rVelocidad', 'Float'),
          ],
        },
      },
    });
    expect(connection.ok()).toBe(true);

    const imported = await request.post(
      `/api/v1/machines/${machineId}/variable-categories/import`,
      { headers, data: { rootNodeId: ROOT, csv: GVL_CSV } },
    );
    expect(imported.ok()).toBe(true);
  });

  test('un AdminCliente configura la receta base y un Operador crea una receta con ella', async ({
    page,
    browser,
  }) => {
    await uiLogin(page, SEED_USER_EMAIL, SEED_USER_PASSWORD);
    await page.getByRole('link', { name: 'Recetas' }).click();
    await page.getByLabel('Máquina').selectOption({ label: machineName });
    await page.getByRole('link', { name: 'Receta base' }).click();
    await expect(page.getByRole('heading', { name: 'Receta base' })).toBeVisible();

    // Variables: nombre visible, una oculta y otra fija y visible.
    const espiras = page.getByRole('article', { name: 'rEspiras' });
    await espiras.getByRole('button', { name: /más ajustes/ }).click();
    await espiras.getByLabel('Nombre visible').fill('Espiras');
    await page
      .getByRole('article', { name: 'rVelocidad' })
      .getByRole('radio', { name: 'Oculta' })
      .check();
    const sentido = page.getByRole('article', { name: 'xSentidoCabezal' });
    await sentido.getByRole('radio', { name: 'Fija y visible' }).check();
    await sentido.getByRole('switch', { name: 'Valor fijo' }).check();

    // Disposición: un título arriba y las dos visibles al 50 %.
    await page.getByRole('tab', { name: 'Disposición' }).click();
    await page.getByRole('button', { name: 'Título de sección' }).click();
    await page.getByLabel('Texto del título de la fila 2').fill('Bobinado');
    await page.getByRole('button', { name: 'Subir la fila 2' }).click();
    await page.getByLabel('Ancho de Espiras').selectOption('6');
    await page.getByLabel('Ancho de xSentidoCabezal').selectOption('6');

    await page.getByRole('tab', { name: 'Vista previa' }).click();
    await expect(page.getByRole('heading', { name: 'Bobinado' })).toBeVisible();

    await page.getByRole('button', { name: 'Guardar receta base' }).click();
    await expect(page.getByText('Receta base guardada.')).toBeVisible();

    // El Operador ve el formulario según la receta base.
    const operadorContext = await browser.newContext();
    const operador = await operadorContext.newPage();
    await uiLogin(operador, SEED_OPERADOR_EMAIL, SEED_OPERADOR_PASSWORD);
    await operador.getByRole('link', { name: 'Recetas' }).click();
    await operador.getByLabel('Máquina').selectOption({ label: machineName });
    await expect(operador.getByRole('link', { name: 'Receta base' })).toBeHidden();
    await operador.getByRole('link', { name: 'Nueva receta' }).click();

    await expect(operador.getByRole('heading', { name: 'Bobinado' })).toBeVisible();
    await expect(operador.getByText('Valor fijo')).toBeVisible();
    await expect(operador.getByRole('spinbutton', { name: 'rVelocidad' })).toHaveCount(0);
    await operador.getByLabel('Título').fill('Bobina con receta base');
    await operador.getByRole('spinbutton', { name: 'Espiras' }).fill('350');
    await operador.getByRole('button', { name: 'Guardar' }).click();

    await expect(operador).toHaveURL(/\/recetas$/);
    await expect(operador.getByRole('cell', { name: 'Bobina con receta base' })).toBeVisible();
    await operadorContext.close();
  });
});

// docs/specs/27-dimensiones-subrecetas.md, "Pruebas": bucle, paso en bloque a
// la dimensión 2 y una condición doble (un desplegable de la receta con «es uno
// de» y un Boolean del bobinado). El Operador ve el tramo solo donde se cumple.
const TREE_GVL_CSV = [
  'Type,Name,Address,DataType,InitValue,Comment,Attribute',
  `VAR_GLOBAL,iTipoBobinado,,INT,,"${HASH}\n PAGINA PROGRAMACION RECETA \n${HASH}\n${STAR}\n PROGRAMACION PARA LA RECETA \n${STAR}\n3 opciones: 0 - A / 1 - B / 2 - C",`,
  'VAR_GLOBAL,iNumBobinados,,INT,,,',
  'VAR_GLOBAL,rEspiras,,REAL,,,',
  'VAR_GLOBAL,xPiramidal,,BOOL,,,',
  'VAR_GLOBAL,rTramo,,REAL,,,',
].join('\n');

test.describe('Receta base con subrecetas', () => {
  let machineName: string;

  test.beforeAll(async ({ request }) => {
    const headers = await apiLogin(request, SEED_USER_EMAIL, SEED_USER_PASSWORD);
    machineName = `E2E subrecetas ${Date.now()}`;
    const created = await request.post('/api/v1/machines', {
      headers,
      data: { name: machineName },
    });
    expect(created.ok()).toBe(true);
    const { id: machineId } = (await created.json()) as { id: string };

    const connection = await request.put(`/api/v1/machines/${machineId}/connection`, {
      headers,
      data: {
        providerType: 'OpcUa',
        connectionConfig: {
          endpointUrl: 'opc.tcp://127.0.0.1:4999',
          securityMode: 'None',
          securityPolicy: 'None',
          authMode: 'Anonymous',
          timeoutMs: 1000,
          samplingIntervalMs: 1000,
          nodeMapping: [
            mapping('iTipoBobinado', 'Int16'),
            mapping('iNumBobinados', 'Int16'),
            mapping('rEspiras', 'Float'),
            mapping('xPiramidal', 'Boolean'),
            mapping('rTramo', 'Float'),
          ],
        },
      },
    });
    expect(connection.ok()).toBe(true);

    const imported = await request.post(
      `/api/v1/machines/${machineId}/variable-categories/import`,
      { headers, data: { rootNodeId: ROOT, csv: TREE_GVL_CSV } },
    );
    expect(imported.ok()).toBe(true);
  });

  test('un AdminCliente define bobinados con condiciones y un Operador los rellena', async ({
    page,
    browser,
  }) => {
    await uiLogin(page, SEED_USER_EMAIL, SEED_USER_PASSWORD);
    await page.getByRole('link', { name: 'Recetas' }).click();
    await page.getByLabel('Máquina').selectOption({ label: machineName });
    await page.getByRole('link', { name: 'Receta base' }).click();
    await expect(page.getByRole('heading', { name: 'Receta base' })).toBeVisible();

    // Desplegable con las opciones de la descripción de la GVL.
    const tipo = page.getByRole('article', { name: 'iTipoBobinado' });
    await tipo.getByRole('button', { name: /más ajustes/ }).click();
    await tipo.getByLabel('Nombre visible').fill('Tipo');
    await tipo.getByRole('button', { name: /Usar las opciones de la descripción/ }).click();

    // Variable de bucle: rango de 1 a 10, empieza en 1.
    const bobinados = page.getByRole('article', { name: 'iNumBobinados' });
    await bobinados.getByRole('button', { name: /más ajustes/ }).click();
    await bobinados.getByLabel('Nombre visible').fill('Bobinados');
    await bobinados.getByLabel('Mínimo').fill('1');
    await bobinados.getByLabel('Máximo').fill('10');
    await bobinados.getByRole('spinbutton', { name: 'Valor por defecto (opcional)' }).fill('1');
    await bobinados.getByRole('checkbox', { name: 'Repite la dimensión 2' }).check();

    // Selección múltiple: las tres variables de bobinado pasan a la dimensión 2.
    for (const name of ['rEspiras', 'xPiramidal', 'rTramo']) {
      await page.getByRole('checkbox', { name: `Seleccionar ${name}` }).check();
    }
    await expect(page.getByRole('heading', { name: '3 seleccionadas' })).toBeVisible();
    await page.getByRole('button', { name: 'Dimensión', exact: true }).click();
    await page.getByLabel('Pasar las seleccionadas a').selectOption('2');
    await page.getByRole('button', { name: 'Aplicar' }).click();
    await expect(page.getByText('Aplicado a las 3 seleccionadas.').first()).toBeVisible();
    await page.getByRole('button', { name: 'Quitar selección' }).click();

    // El tramo solo se ve con el tipo B o C y el piramidal activado.
    const tramo = page.getByRole('article', { name: 'rTramo' });
    await tramo.getByRole('button', { name: /más ajustes/ }).click();
    await tramo.getByRole('button', { name: 'Añadir condición' }).click();
    await tramo.getByLabel('Variable').selectOption('iTipoBobinado');
    await tramo.getByLabel('Condición').selectOption('IN');
    const values = tramo.getByRole('group', { name: 'Valores' });
    await values.getByRole('checkbox', { name: 'A' }).uncheck();
    await values.getByRole('checkbox', { name: 'B' }).check();
    await values.getByRole('checkbox', { name: 'C' }).check();
    await tramo.getByRole('button', { name: 'Añadir condición' }).click();
    await tramo.getByLabel('Variable').nth(1).selectOption('xPiramidal');
    await expect(tramo.getByText(/^Se ve si Tipo .* y xPiramidal/)).toBeVisible();
    await tramo.getByRole('spinbutton', { name: 'Valor cuando está oculta' }).fill('0');

    // Disposición: la subreceta se llama «Bobinado».
    await page.getByRole('tab', { name: 'Disposición' }).click();
    await page.getByRole('radio', { name: 'Dimensión 2' }).check();
    await page.getByLabel('Nombre de la subreceta').fill('Bobinado');
    await expect(page.getByRole('radio', { name: 'Dimensión 2 · Bobinado' })).toBeChecked();

    await page.getByRole('button', { name: 'Guardar receta base' }).click();
    await expect(page.getByText('Receta base guardada.')).toBeVisible();

    // El Operador crea una receta con dos bobinados.
    const operadorContext = await browser.newContext();
    const operador = await operadorContext.newPage();
    await uiLogin(operador, SEED_OPERADOR_EMAIL, SEED_OPERADOR_PASSWORD);
    await operador.getByRole('link', { name: 'Recetas' }).click();
    await operador.getByLabel('Máquina').selectOption({ label: machineName });
    await operador.getByRole('link', { name: 'Nueva receta' }).click();

    await operador.getByLabel('Título').fill('Bobina con dos bobinados');
    await operador.getByRole('combobox', { name: 'Tipo' }).selectOption({ label: 'C' });
    await operador.getByRole('spinbutton', { name: 'Bobinados' }).fill('2');
    const pager = operador.getByRole('navigation', { name: 'Bobinados' });
    await expect(pager).toContainText('Bobinado 1 de 2');

    // Bobinado 1: con piramidal, aparece el tramo.
    const tramoField = operador.getByRole('spinbutton', { name: 'rTramo' });
    await expect(tramoField).toHaveCount(0);
    await operador.getByRole('switch', { name: /xPiramidal/ }).check();
    await tramoField.fill('5');
    await operador.getByRole('spinbutton', { name: 'rEspiras' }).fill('10');

    // Bobinado 2: sin piramidal, no hay tramo.
    await pager.getByRole('button', { name: 'Siguiente' }).click();
    await expect(pager).toContainText('Bobinado 2 de 2');
    await expect(tramoField).toHaveCount(0);
    await operador.getByRole('spinbutton', { name: 'rEspiras' }).fill('12');

    // Con el tipo A el tramo desaparece también en el primero.
    await operador.getByRole('combobox', { name: 'Tipo' }).selectOption({ label: 'A' });
    await pager.getByRole('button', { name: 'Anterior' }).click();
    await expect(pager).toContainText('Bobinado 1 de 2');
    await expect(tramoField).toHaveCount(0);

    await operador.getByRole('button', { name: 'Guardar' }).click();
    await expect(operador).toHaveURL(/\/recetas$/);
    await expect(operador.getByRole('cell', { name: 'Bobina con dos bobinados' })).toBeVisible();
    await operadorContext.close();
  });
});
