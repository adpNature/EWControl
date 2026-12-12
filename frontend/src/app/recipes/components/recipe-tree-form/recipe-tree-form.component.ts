import { NgTemplateOutlet } from '@angular/common';
import {
  Component,
  ElementRef,
  EventEmitter,
  Input,
  OnChanges,
  Output,
  inject,
  signal,
} from '@angular/core';
import { RecipeLayout } from '../../entities/recipe-template.model';
import { RecipePath, RecipeValue, RecipeVariable } from '../../entities/recipe.model';
import { variableLabel } from '../../use-cases/recipe-rules';
import {
  NodeState,
  RecipeFormModel,
  countMismatch,
  dimensionInfo,
  issueKey,
  pathKey,
  searchTree,
  subtreeStatus,
  variablesOf,
} from '../../use-cases/recipe-tree';
import {
  RecipeLayoutComponent,
  RecipeLayoutDevice,
} from '../recipe-layout/recipe-layout.component';
import {
  RecipeSubrecipePagerComponent,
  plural,
} from '../recipe-subrecipe-pager/recipe-subrecipe-pager.component';
import { RecipeValueFieldComponent } from '../recipe-value-field/recipe-value-field.component';

export interface TreeValueChange {
  path: RecipePath;
  variable: RecipeVariable;
  value: RecipeValue | null;
}

interface LevelView {
  dimension: number;
  name: string;
  children: NodeState[];
  page: number;
  current: NodeState | undefined;
  mismatch: { expected: number; actual: number } | null;
  repeatLabel: string;
}

/**
 * Valores de una receta con subrecetas (docs/specs/27-dimensiones-subrecetas.md,
 * "Formulario de recetas"): la disposición de la dimensión 1 y, debajo, cada
 * dimensión repetida con su paginador, una sola subreceta por nivel a la vez y,
 * dentro, el nivel siguiente. Las variables ocultas por sus condiciones no se
 * pintan. Con `filter`, una lista de las variables que coinciden con la
 * subreceta a la que pertenecen. No guarda nada: emite los cambios y la página
 * decide (crear subrecetas, pedir confirmación…).
 */
@Component({
  selector: 'app-recipe-tree-form',
  standalone: true,
  imports: [
    NgTemplateOutlet,
    RecipeLayoutComponent,
    RecipeSubrecipePagerComponent,
    RecipeValueFieldComponent,
  ],
  templateUrl: './recipe-tree-form.component.html',
  styleUrl: './recipe-tree-form.component.scss',
})
export class RecipeTreeFormComponent implements OnChanges {
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);

  @Input({ required: true }) model!: RecipeFormModel;
  /** Nodos del árbol ya evaluados (`flattenTree`), la raíz primero. */
  @Input({ required: true }) states: NodeState[] = [];
  /** Problemas del Backend por `issueKey`. */
  @Input() serverIssues: Readonly<Record<string, string>> = {};
  /** Muestra los errores del cliente (tras intentar guardar). */
  @Input() showErrors = false;
  @Input() device: RecipeLayoutDevice | null = null;
  @Input() idPrefix = 'recipe';
  /** Texto de búsqueda: con él se pinta la lista de variables que coinciden. */
  @Input() filter = '';

  @Output() valueChange = new EventEmitter<TreeValueChange>();
  @Output() copyPrevious = new EventEmitter<RecipePath>();
  /** Descartar las subrecetas que sobran de un nodo (la página pide confirmación). */
  @Output() trimRequest = new EventEmitter<{ path: RecipePath; count: number }>();

  /** Página abierta de cada nivel, por la ruta de su nodo padre. */
  readonly pages = signal<Record<string, number>>({});

  private childrenByParent = new Map<string, NodeState[]>();

  ngOnChanges(): void {
    this.childrenByParent = new Map();
    for (const state of this.states) {
      if (state.path.length === 0) {
        continue;
      }
      const parent = pathKey(state.path.slice(0, -1));
      this.childrenByParent.set(parent, [...(this.childrenByParent.get(parent) ?? []), state]);
    }
  }

  get root(): NodeState | undefined {
    return this.states[0];
  }

  get searchResults() {
    const text = normalize(this.filter);
    return searchTree(this.model, this.states, text, (variable) =>
      normalize(
        `${variable.signalVariableName} ${variable.label ?? ''} ${variable.comment ?? ''}`,
      ).includes(text),
    );
  }

  variablesOf(dimension: number): RecipeVariable[] {
    return variablesOf(this.model, dimension);
  }

  layoutOf(dimension: number): RecipeLayout | null {
    return this.model.layouts.get(dimension) ?? null;
  }

  /** Variables de la dimensión que no se pintan por sus condiciones. */
  hiddenOf(state: NodeState): ReadonlySet<string> {
    return new Set(
      variablesOf(this.model, state.dimension)
        .map((variable) => variable.signalVariableName)
        .filter((name) => !state.evaluation.visible.has(name)),
    );
  }

  levelOf(parent: NodeState): LevelView | null {
    const repeat = parent.evaluation.repeat;
    if (!repeat) {
      return null;
    }
    const dimension = parent.dimension + 1;
    const children = this.childrenByParent.get(pathKey(parent.path)) ?? [];
    const page = Math.min(
      this.pages()[pathKey(parent.path)] ?? 0,
      Math.max(0, children.length - 1),
    );
    const repeatVariable = this.model.variables.find(
      (variable) => variable.signalVariableName === repeat.variable,
    );
    return {
      dimension,
      name: dimensionInfo(this.model, dimension)?.name ?? `Dimensión ${dimension}`,
      children,
      page,
      current: children[page],
      mismatch: countMismatch(parent),
      repeatLabel: repeatVariable ? variableLabel(repeatVariable) : repeat.variable,
    };
  }

  pluralOf(name: string): string {
    return plural(name);
  }

  statusesOf(level: LevelView) {
    return level.children.map((child) => subtreeStatus(this.states, child.path, this.serverIssues));
  }

  key(path: RecipePath): string {
    return pathKey(path) || 'root';
  }

  titleId(path: RecipePath): string {
    return `${this.idPrefix}-title-${this.key(path)}`;
  }

  valueFor(state: NodeState, variable: RecipeVariable): RecipeValue | null {
    return state.node.values[variable.signalVariableName] ?? null;
  }

  errorOf(state: NodeState, variable: RecipeVariable): string | null {
    const serverIssue = this.serverIssues[issueKey(state.path, variable.signalVariableName)];
    if (serverIssue) {
      return serverIssue;
    }
    return this.showErrors ? (state.errors[variable.signalVariableName] ?? null) : null;
  }

  /** Problema del Backend de una subreceta entera (sin variable). */
  nodeIssue(state: NodeState): string | null {
    return this.serverIssues[issueKey(state.path)] ?? null;
  }

  emitValue(state: NodeState, variable: RecipeVariable, value: RecipeValue | null): void {
    this.valueChange.emit({ path: state.path, variable, value });
  }

  setPage(parent: NodeState, page: number): void {
    this.pages.update((pages) => ({ ...pages, [pathKey(parent.path)]: page }));
    this.focusTitle([...parent.path, page]);
  }

  /** Abre las páginas que llevan a `path` (p. ej. al primer error). */
  openPath(path: RecipePath): void {
    this.pages.update((pages) => {
      const next = { ...pages };
      path.forEach((index, depth) => {
        next[pathKey(path.slice(0, depth))] = index;
      });
      return next;
    });
  }

  private focusTitle(path: RecipePath): void {
    setTimeout(() =>
      this.host.nativeElement.querySelector<HTMLElement>(`#${this.titleId(path)}`)?.focus(),
    );
  }
}

function normalize(text: string): string {
  return text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim();
}
