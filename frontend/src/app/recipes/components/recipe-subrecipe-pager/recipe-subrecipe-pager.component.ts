import { Component, EventEmitter, Input, Output } from '@angular/core';
import { IconComponent } from '../../../shared/ui/icon/icon.component';
import { PAGER_BUTTON_LIMIT, SubrecipeStatus } from '../../use-cases/recipe-tree';

const STATUS_LABELS: Readonly<Record<SubrecipeStatus, string>> = {
  complete: 'completa',
  errors: 'con errores',
  empty: 'sin rellenar',
};

/**
 * Paginador de un nivel de subrecetas (docs/specs/27-dimensiones-subrecetas.md,
 * "Formulario de recetas"): «Anterior», «Siguiente» y un botón por subreceta
 * cuando hay 10 o menos (si hay más, un desplegable). Es un `nav` con
 * `aria-current="page"` en la abierta y el estado de cada página en su nombre
 * accesible. Por debajo de `md` se reduce a «Anterior», «N de M» y «Siguiente».
 * Tiene estado y comportamiento, así que es un componente (regla 12.4).
 */
@Component({
  selector: 'app-recipe-subrecipe-pager',
  standalone: true,
  imports: [IconComponent],
  templateUrl: './recipe-subrecipe-pager.component.html',
  styleUrl: './recipe-subrecipe-pager.component.scss',
})
export class RecipeSubrecipePagerComponent {
  /** Nombre de la dimensión («Bobinado»). */
  @Input({ required: true }) name!: string;
  /** Estado de cada subreceta, en orden. */
  @Input({ required: true }) statuses: SubrecipeStatus[] = [];
  @Input({ required: true }) current = 0;
  /** Prefijo de ids, para que dos paginadores no choquen. */
  @Input() idPrefix = 'pager';

  @Output() pageChange = new EventEmitter<number>();

  get total(): number {
    return this.statuses.length;
  }

  get useSelect(): boolean {
    return this.total > PAGER_BUTTON_LIMIT;
  }

  get navLabel(): string {
    return plural(this.name);
  }

  pageLabel(index: number): string {
    return `${this.name} ${index + 1}, ${STATUS_LABELS[this.statuses[index]]}`;
  }

  statusLabel(index: number): string {
    return STATUS_LABELS[this.statuses[index]];
  }

  go(index: number): void {
    if (index >= 0 && index < this.total && index !== this.current) {
      this.pageChange.emit(index);
    }
  }

  onSelect(event: Event): void {
    this.go(Number((event.target as HTMLSelectElement).value));
  }
}

/** Plural sencillo para el nombre del `nav` («Bobinado» → «Bobinados», «Capa» → «Capas»). */
export function plural(name: string): string {
  const trimmed = name.trim();
  if (!trimmed || /s$/i.test(trimmed)) {
    return trimmed;
  }
  return /[aeiouáéó]$/i.test(trimmed) ? `${trimmed}s` : `${trimmed}es`;
}
