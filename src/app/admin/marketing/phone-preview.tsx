"use client";

import type { ConsentChannel } from "@/lib/marketing-shared";
import {
  renderTemplate,
  sampleValues,
  type OfferInput,
  type PreviewContext,
} from "@/lib/marketing-campaigns-shared";

// Vista previa del mensaje dentro de un celular. Siempre con DATOS DE EJEMPLO: el nombre, el
// cupón y las fechas no son de ningún cliente real, y el cartel lo aclara. El texto se muestra
// como texto plano, nunca como HTML.

export default function PhonePreview({
  channel,
  subject,
  body,
  offer,
  context,
  campaignId = null,
}: {
  channel: ConsentChannel;
  subject: string;
  body: string;
  offer: Pick<OfferInput, "offerType" | "offerValue" | "offerValidDays">;
  context: PreviewContext;
  campaignId?: string | null;
}) {
  const values = sampleValues(context, offer, new Date(), campaignId);
  const text = renderTemplate(body, values);
  const title = renderTemplate(subject, values);
  const empty = !body.trim();

  return (
    <div className="mx-auto w-full max-w-[300px]">
      <p className="mb-2 text-center text-xs font-semibold text-amber-700">
        Vista previa con datos de ejemplo
      </p>
      <div className="rounded-[2rem] border-4 border-neutral-800 bg-neutral-100 p-3 shadow-lg">
        <div className="mx-auto mb-3 h-1.5 w-16 rounded-full bg-neutral-800" />
        {channel === "EMAIL" ? (
          <div className="rounded-xl bg-white p-3 text-sm shadow-sm">
            <p className="text-xs text-neutral-500">De: {context.storeName}</p>
            <p className="text-xs text-neutral-500">Para: {values.nombre}</p>
            <p className="mt-1 break-words font-bold text-neutral-900">
              {title.trim() || <span className="font-normal text-neutral-400">(sin asunto)</span>}
            </p>
            <hr className="my-2 border-neutral-200" />
            <p className="whitespace-pre-wrap break-words text-neutral-800">
              {empty ? <span className="text-neutral-400">Acá va a aparecer tu mensaje.</span> : text}
            </p>
          </div>
        ) : (
          <div className="rounded-xl bg-[#e5ddd5] p-3">
            <div className="ml-auto max-w-[92%] rounded-xl rounded-tr-sm bg-[#dcf8c6] p-2.5 text-sm text-neutral-900 shadow-sm">
              <p className="whitespace-pre-wrap break-words">
                {empty ? <span className="text-neutral-500">Acá va a aparecer tu mensaje.</span> : text}
              </p>
            </div>
          </div>
        )}
      </div>
      <p className="mt-2 text-center text-xs text-neutral-500">
        El código de descuento y el nombre son de ejemplo. En el envío real, cada cliente recibe los suyos.
      </p>
    </div>
  );
}
