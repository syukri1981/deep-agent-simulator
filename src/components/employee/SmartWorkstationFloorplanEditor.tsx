"use client";

import { useCallback, useRef, useState } from "react";
import type { EmployeeWorkstationProjection } from "@/lib/employee/projection";
import type { SmartWorkstationData } from "@/lib/employee/smart-workstation";
import type { SmartWorkstationPreferences } from "@/lib/employee/workstation-preferences";
import SmartVirtualOfficeScene from "@/components/employee/SmartVirtualOfficeScene";

export default function SmartWorkstationFloorplanEditor({
  projection,
  data,
}: {
  projection: EmployeeWorkstationProjection;
  data: SmartWorkstationData;
}) {
  const [preferences, setPreferences] = useState(data.preferences);
  const preferencesRef = useRef(data.preferences);

  const savePreferences = useCallback(async (next: SmartWorkstationPreferences) => {
    const previous = preferencesRef.current;
    preferencesRef.current = next;
    setPreferences(next);
    try {
      const response = await fetch("/api/employee/smart-workstation/preferences", {
        method: "PATCH",
        credentials: "same-origin",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(next),
      });
      if (!response.ok) throw new Error("Could not save floorplan preferences.");
      return true;
    } catch {
      if (preferencesRef.current === next) {
        preferencesRef.current = previous;
        setPreferences(previous);
      }
      return false;
    }
  }, []);

  return (
    <main className="relative h-dvh w-full overflow-hidden bg-paper">
      <SmartVirtualOfficeScene
        employee={projection.employee}
        orchestrator={projection.bot}
        preferences={preferences}
        onPreferencesChange={savePreferences}
        editorMode
      />
    </main>
  );
}
