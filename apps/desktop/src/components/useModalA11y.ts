import { useEffect } from 'react';

let openModalCount = 0;

/**
 * Maneja cierre con Escape y bloqueo de scroll del documento mientras la modal está abierta.
 */
export function useModalA11y(isOpen: boolean, onClose: () => void, disabled = false): void {
  useEffect(() => {
    if (!isOpen) return;
    openModalCount += 1;
    if (openModalCount === 1) {
      document.body.style.overflow = 'hidden';
    }
    return () => {
      openModalCount = Math.max(0, openModalCount - 1);
      if (openModalCount === 0) {
        document.body.style.overflow = '';
      }
    };
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !disabled) {
        event.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose, disabled]);
}
