/** Production can pin one paired device without revoking the Windows rollback device. */
export function vmHelperId(): string | null {
  return process.env.VITRIOL_VM_HELPER_ID?.trim() || null;
}

export function isOperationalHelper(helperId: string): boolean {
  const selected = vmHelperId();
  return selected === null || selected === helperId;
}
