/** Native dialogs handle Escape and focus trapping. Focus the sheet so Safari doesn't highlight the first button. */
export function sheet(open: boolean, reset?: () => void) {
  return (dialog: HTMLDialogElement) => {
    dialog.tabIndex = -1;
    // A tap on the backdrop lands on the dialog itself; closing fires the sheet's onclose.
    dialog.onclick = (e) => e.target === dialog && dialog.close();
    if (open === dialog.open) return;
    if (!open) return dialog.close();
    reset?.();
    dialog.showModal();
    dialog.focus();
  };
}
