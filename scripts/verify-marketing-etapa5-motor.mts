import {
  BATCH_SIZE,
  DAILY_SEND_LIMIT,
  FREQUENCY_COOLDOWN_DAYS,
  MAX_ATTEMPTS,
  arDayStart,
  arHour,
  frequencyCutoff,
  isQuietHour,
  retryDelayMs,
} from "../src/lib/marketing-policy";
import { canTransition, ACTIVE_STATUSES, type CampaignStatus } from "../src/lib/marketing-campaigns-shared";
import { exclusionReason, resolveAudience, type CustomerFacts } from "../src/lib/marketing-segments-engine";

// Etapa 5 de Blend Marketing: reglas de política (horario, frecuencia, reintentos) y de
// elegibilidad, con datos INVENTADOS (no toca la base). Se corre con:
//   npx tsx --env-file=.env scripts/verify-marketing-etapa5-motor.mts

const results: string[] = [];
let failed = 0;
function check(name: string, ok: boolean, extra = "") {
  results.push(`${ok ? "OK  " : "FAIL"} ${name}${extra ? " — " + extra : ""}`);
  if (!ok) failed++;
}

// Argentina es UTC-3 todo el año: las 15:00 UTC son las 12:00 allá.
const at = (utcH: number, utcM = 0, day = 17) => new Date(Date.UTC(2026, 9, day, utcH, utcM));

// --- Horario de silencio (hora de Argentina) -------------------------------------------------------------------
check("hora de Argentina: 15:00 UTC = 12", arHour(at(15)) === 12);
check("mediodía: se puede enviar", !isQuietHour(at(15)));
check("08:00 en Argentina: se puede enviar (el silencio termina a las 8)", !isQuietHour(at(11)));
check("07:59 en Argentina: silencio", isQuietHour(at(10, 59)));
check("21:59 en Argentina: se puede enviar", !isQuietHour(at(0, 59, 18)));
check("22:00 en Argentina: silencio", isQuietHour(at(1, 0, 18)));
check("madrugada (03:00 en Argentina): silencio", isQuietHour(at(6)));
check("la hora de Argentina cruza la medianoche UTC bien (02:00 UTC = 23:00 del día anterior)", arHour(at(2)) === 23 && isQuietHour(at(2)));

// --- Día de Argentina ----------------------------------------------------------------------------------------------
check("el día arranca a las 03:00 UTC", arDayStart(at(15)).toISOString() === "2026-10-17T03:00:00.000Z", arDayStart(at(15)).toISOString());
check("a las 01:00 UTC todavía es el día anterior de Argentina", arDayStart(at(1)).toISOString() === "2026-10-16T03:00:00.000Z", arDayStart(at(1)).toISOString());

// --- Reintentos y frecuencia ------------------------------------------------------------------------------------------
check("reintentos: espera de 2, 4 y 8 minutos", retryDelayMs(1) === 2 * 60_000 && retryDelayMs(2) === 4 * 60_000 && retryDelayMs(3) === 8 * 60_000);
check("máximo de intentos por mensaje", MAX_ATTEMPTS === 3);
check("ventana de frecuencia de 7 días", FREQUENCY_COOLDOWN_DAYS === 7 && frequencyCutoff(at(15)).toISOString() === "2026-10-10T15:00:00.000Z", frequencyCutoff(at(15)).toISOString());
check("límites de partida razonables", DAILY_SEND_LIMIT > 0 && BATCH_SIZE > 0 && BATCH_SIZE <= DAILY_SEND_LIMIT);

// --- Elegibilidad con la regla de frecuencia ----------------------------------------------------------------------------
const cust = (id: string, extra: Partial<CustomerFacts> = {}): CustomerFacts => ({
  id, firstName: id, lastName: "", email: `${id}@example.com`, phone: "5491100000001", orders: [], consent: { EMAIL: "GRANTED" }, ...extra,
});
const recent = new Set(["B", "D"]);
const A = cust("A");
const B = cust("B");
const C = cust("C", { consent: { EMAIL: "REVOKED" } });
const D = cust("D", { consent: {} });
check("sin la regla de frecuencia, A y B pueden recibir", exclusionReason(A, "EMAIL") === null && exclusionReason(B, "EMAIL") === null);
check("B ya recibió una campaña hace poco: queda afuera", exclusionReason(B, "EMAIL", recent) === "recent_campaign");
check("A no recibió nada reciente: puede recibir", exclusionReason(A, "EMAIL", recent) === null);
check("una baja gana sobre la frecuencia (C)", exclusionReason({ ...C }, "EMAIL", new Set(["C"])) === "revoked");
check("sin consentimiento gana sobre la frecuencia (D)", exclusionReason(D, "EMAIL", recent) === "no_consent");
check("un email inválido gana sobre la frecuencia", exclusionReason(cust("E", { email: "foo" }), "EMAIL", new Set(["E"])) === "invalid_email");
const audience = resolveAudience([A, B, C, D], "EMAIL", recent);
check("la audiencia con frecuencia: solo A", audience.eligible.map((c) => c.id).join(",") === "A" && audience.reasons.recent_campaign === 1 && audience.reasons.revoked === 1 && audience.reasons.no_consent === 1, JSON.stringify(audience.reasons));

// --- Estados del envío -----------------------------------------------------------------------------------------------------
const s = (a: CampaignStatus, b: CampaignStatus) => canTransition(a, b);
check("programada pasa a enviando, pausada o cancelada", s("SCHEDULED", "SENDING") && s("SCHEDULED", "PAUSED") && s("SCHEDULED", "CANCELLED"));
check("enviando pasa a finalizada, fallida, pausada o cancelada", s("SENDING", "FINISHED") && s("SENDING", "FAILED") && s("SENDING", "PAUSED") && s("SENDING", "CANCELLED"));
check("pausada se reanuda (enviando) o se cancela, pero no termina sola", s("PAUSED", "SENDING") && s("PAUSED", "CANCELLED") && !s("PAUSED", "FINISHED"));
check("no se vuelve atrás: enviando no vuelve a programada ni a borrador", !s("SENDING", "SCHEDULED") && !s("SENDING", "DRAFT") && !s("SCHEDULED", "DRAFT"));
check("estados con trabajo pendiente", ACTIVE_STATUSES.join() === "SCHEDULED,SENDING,PAUSED");

console.log(results.join("\n"));
console.log(failed === 0 ? "TODO OK" : `${failed} FALLAS`);
process.exit(failed === 0 ? 0 : 1);
