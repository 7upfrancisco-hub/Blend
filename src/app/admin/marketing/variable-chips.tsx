"use client";

import { VARIABLES } from "@/lib/marketing-campaigns-shared";

// Botones para insertar una variable al final del texto. Las variables de oferta se marcan
// porque solo funcionan si la campaña tiene una oferta.
export default function VariableChips({
  onInsert,
  hasOffer = true,
}: {
  onInsert: (variable: string) => void;
  // En una plantilla no se sabe todavía si la campaña va a tener oferta.
  hasOffer?: boolean;
}) {
  return (
    <div className="mt-1 flex flex-wrap items-center gap-1.5">
      <span className="text-xs text-neutral-500">Agregar:</span>
      {VARIABLES.map((v) => (
        <button
          key={v.key}
          type="button"
          title={v.description + (v.needsOffer && !hasOffer ? " (necesita una oferta en la campaña)" : "")}
          onClick={() => onInsert(`{${v.key}}`)}
          className={
            "rounded-full border px-2.5 py-0.5 text-xs font-semibold transition " +
            (v.needsOffer && !hasOffer
              ? "border-neutral-200 text-neutral-400 hover:bg-neutral-50"
              : "border-neutral-300 text-neutral-700 hover:bg-neutral-50")
          }
        >
          {`{${v.key}}`}
        </button>
      ))}
    </div>
  );
}
