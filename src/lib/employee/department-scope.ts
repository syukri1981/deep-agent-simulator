export function normalizeDepartment(value: unknown): string {
  return typeof value === "string" ? value.trim().toLocaleLowerCase("en-US") : "";
}

/** All three live identity records must name one non-empty department to share the scope. */
export function sameDepartmentScope(manager: unknown, employee: unknown, agent: unknown = employee): boolean {
  const expected = normalizeDepartment(manager);
  return Boolean(expected) && normalizeDepartment(employee) === expected && normalizeDepartment(agent) === expected;
}
