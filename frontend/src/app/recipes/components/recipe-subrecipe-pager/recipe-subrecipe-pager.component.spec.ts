import { render, screen } from '@testing-library/angular';
import userEvent from '@testing-library/user-event';
import { SubrecipeStatus } from '../../use-cases/recipe-tree';
import { RecipeSubrecipePagerComponent, plural } from './recipe-subrecipe-pager.component';

async function renderPager(statuses: SubrecipeStatus[], current = 0) {
  const pageChange = vi.fn();
  await render(RecipeSubrecipePagerComponent, {
    inputs: { name: 'Bobinado', statuses, current },
    on: { pageChange },
  });
  return pageChange;
}

describe('RecipeSubrecipePagerComponent (docs/specs/27-dimensiones-subrecetas.md)', () => {
  it('es un nav con la posición y el estado de cada página en su nombre accesible', async () => {
    const pageChange = await renderPager(['complete', 'errors', 'empty'], 1);

    const nav = screen.getByRole('navigation', { name: 'Bobinados' });
    expect(nav).toHaveTextContent('Bobinado 2 de 3');
    const current = screen.getByRole('button', { name: 'Bobinado 2, con errores', hidden: true });
    expect(current).toHaveAttribute('aria-current', 'page');
    expect(
      screen.getByRole('button', { name: 'Bobinado 3, sin rellenar', hidden: true }),
    ).not.toHaveAttribute('aria-current');

    await userEvent.click(screen.getByRole('button', { name: 'Anterior' }));
    expect(pageChange).toHaveBeenLastCalledWith(0);
    await userEvent.click(screen.getByRole('button', { name: 'Siguiente' }));
    expect(pageChange).toHaveBeenLastCalledWith(2);
  });

  it('desactiva «Anterior» en la primera y «Siguiente» en la última', async () => {
    await renderPager(['complete'], 0);

    expect(screen.getByRole('button', { name: 'Anterior' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Siguiente' })).toBeDisabled();
  });

  it('con más de 10 páginas usa un desplegable', async () => {
    const pageChange = await renderPager(
      Array.from({ length: 12 }, () => 'complete'),
      0,
    );

    expect(screen.queryByRole('button', { name: /Bobinado 1,/, hidden: true })).toBeNull();
    await userEvent.selectOptions(
      screen.getByRole('combobox', { name: 'Ir a', hidden: true }),
      '11',
    );
    expect(pageChange).toHaveBeenLastCalledWith(11);
  });

  it('pone el plural del nombre de la dimensión', () => {
    expect(plural('Bobinado')).toBe('Bobinados');
    expect(plural('Capa exterior')).toBe('Capa exteriores');
    expect(plural('Lote')).toBe('Lotes');
    expect(plural('Pasos')).toBe('Pasos');
    expect(plural('Capa')).toBe('Capas');
    expect(plural('Bobinador')).toBe('Bobinadores');
  });
});
