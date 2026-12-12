export type ToastType = 'success' | 'warning' | 'danger' | 'info';

/** Botón opcional del toast (p. ej. «Deshacer»). Pulsarlo ejecuta `run` y cierra el toast. */
export interface ToastAction {
  label: string;
  run: () => void;
}

export interface ToastRequest {
  type: ToastType;
  message: string;
  action?: ToastAction;
}

export interface Toast extends ToastRequest {
  id: number;
}
