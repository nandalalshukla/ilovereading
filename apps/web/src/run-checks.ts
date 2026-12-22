export type CapabilityCheck = readonly [label: string, run: () => boolean | Promise<boolean>];

export async function runChecks(checks: readonly CapabilityCheck[]) {
  return Promise.all(
    checks.map(async ([label, run]) => {
      try {
        return { label, status: (await run()) ? 'Available' : 'Unavailable' } as const;
      } catch {
        return { label, status: 'Check failed' } as const;
      }
    }),
  );
}
