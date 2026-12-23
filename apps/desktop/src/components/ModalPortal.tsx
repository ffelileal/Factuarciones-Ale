import type { ReactNode } from 'react';
import { createPortal } from 'react-dom';

/**
 * Monta modales directamente en document.body para evitar que transformaciones
 * o contenedores con overflow recorten el backdrop o la ventana.
 */
export function ModalPortal({ children }: { children: ReactNode }) {
  if (typeof document === 'undefined') return <>{children}</>;
  return createPortal(children, document.body);
}
