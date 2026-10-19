import { NextResponse } from "next/server";
import { getUserRole } from "@/lib/tenant";

// Segunda barrera para las rutas que solo debe usar el gerente. La primera es middleware.ts
// (que ya le niega a la cocina todo lo que no esté en su lista); esto repite la comprobación
// dentro de la propia ruta, para que si alguien agrega un permiso de más en la lista, las
// rutas sensibles sigan cerradas. Devuelve la respuesta 403 si no corresponde, o null si sigue.
export function managerOnly(request: Request): NextResponse | null {
  if (getUserRole(request) === "MANAGER") return null;
  return NextResponse.json(
    { error: "No tenés permiso para hacer esto.", code: "forbidden" },
    { status: 403 }
  );
}
