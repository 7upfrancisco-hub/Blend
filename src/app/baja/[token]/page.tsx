import type { Metadata } from "next";
import { describeUnsubscribe } from "@/lib/marketing-unsubscribe";
import UnsubscribeButton from "./unsubscribe-button";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Darse de baja de las promociones",
  robots: { index: false, follow: false },
};

// Pantalla pública a la que lleva el enlace de baja de cada mail de campaña. Un clic en el enlace
// solo abre esta pantalla; la baja se da al confirmar (así un antivirus que abre los links del mail
// no da de baja a nadie).
export default async function BajaPage({ params }: { params: { token: string } }) {
  const info = await describeUnsubscribe(decodeURIComponent(params.token)).catch(() => null);

  return (
    <main className="mx-auto flex min-h-screen max-w-md flex-col justify-center px-6 py-12 font-blend">
      {info ? (
        <>
          <h1 className="text-2xl font-extrabold tracking-tight text-blend-navy">
            {info.alreadyOut ? "Ya no recibís promociones" : "¿Querés dejar de recibir promociones?"}
          </h1>
          <p className="mt-3 text-slate-600">
            {info.alreadyOut
              ? `Ya te diste de baja de las promociones de ${info.storeName}. No vas a recibir más mails de campañas.`
              : `Vas a dejar de recibir los mails de promociones de ${info.storeName}. Tus pedidos y su seguimiento no cambian.`}
          </p>
          {!info.alreadyOut && <UnsubscribeButton token={params.token} storeName={info.storeName} />}
        </>
      ) : (
        <>
          <h1 className="text-2xl font-extrabold tracking-tight text-blend-navy">Este enlace no es válido</h1>
          <p className="mt-3 text-slate-600">
            Puede que esté incompleto o que ya no exista. Si querés dejar de recibir promociones, usá el enlace de baja de
            cualquier mail del local.
          </p>
        </>
      )}
    </main>
  );
}
