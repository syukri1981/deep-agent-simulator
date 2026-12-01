export interface ModelAssignmentRecord {
  id: number;
  name: string;
  modelId: number | null;
  isRetired: boolean;
}

/** Only active roster assignments should block removing a model from the live catalogue. */
export function activeModelAssignmentUsers(rows: ModelAssignmentRecord[], modelId: number): ModelAssignmentRecord[] {
  return rows.filter((agent) => agent.modelId === modelId && !agent.isRetired);
}
