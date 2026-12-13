/** Native dialogs handle Escape and focus trapping. Focus the sheet so Safari doesn't highlight the first button. */
export function sheet(open: boolean, reset?: () => void) {
  return (dialog: HTMLDialogElement) => {
    if (open === dialog.open) return;
    if (!open) return dialog.close();
    reset?.();
    dialog.showModal();
    dialog.focus();
  };
}
