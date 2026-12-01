import { redirect } from "next/navigation";

/** Compatibility spelling for workspace links shared with the employee team. */
export default function ModsWorkspaceAliasPage() {
  redirect("/mod-workspace");
}
