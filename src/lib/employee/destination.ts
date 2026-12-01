export type EmployeeDestination = "employee" | "smart-workstation" | "mod-workspace";

/** A closed destination set; arbitrary paths from form inputs are never accepted. */
export function parseEmployeeDestination(value: unknown): EmployeeDestination {
  if (value === "smart-workstation" || value === "mod-workspace") return value;
  return "employee";
}

export function employeePasswordPath(employeeId: string, destination: EmployeeDestination): string {
  return `/employee/${employeeId}/password?returnTo=${destination}`;
}

export function employeeWorkstationPath(employeeId: string, destination: EmployeeDestination): string {
  if (destination === "smart-workstation") return "/smart-workstation";
  if (destination === "mod-workspace") return "/mod-workspace";
  return `/employee/${employeeId}/workstation`;
}
