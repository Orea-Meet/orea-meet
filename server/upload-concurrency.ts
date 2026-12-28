/** A small process-local gate for memory-buffered uploads. */
export function createUploadConcurrencyGate(maxConcurrent: number) {
  if (!Number.isInteger(maxConcurrent) || maxConcurrent < 1) {
    throw new Error('maxConcurrent must be a positive integer');
  }

  let active = 0;

  return {
    tryAcquire(): (() => void) | null {
      if (active >= maxConcurrent) return null;
      active += 1;
      let released = false;
      return () => {
        if (released) return;
        released = true;
        active -= 1;
      };
    },
    get activeCount(): number {
      return active;
    }
  };
}
