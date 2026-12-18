/** Reject missing or repeated values for a single-valued HTTP parameter. */
export function singleParameter(params: URLSearchParams, name: string): string | null {
  const values = params.getAll(name);
  return values.length === 1 ? values[0] : null;
}
