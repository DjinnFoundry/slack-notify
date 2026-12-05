/**
 * Avisos a un canal de Slack por incoming webhook.
 *
 * La URL del webhook lleva dentro el canal y es la credencial, así que quien
 * avisa solo guarda un secreto y no maneja tokens. Lo que vuelve nunca la
 * contiene: un resultado se puede registrar o mandar a Sentry tal cual.
 *
 * Nunca lanza. Quien avisa ya ha hecho su trabajo (guardar un alta, cobrar) y
 * un Slack caído no puede deshacerlo; decide él qué hacer con un aviso que no
 * llegó: reintentar, devolver un 5xx o reportarlo.
 */

/** Lo que pasó con un aviso. */
export type SlackPost =
  | { ok: true }
  /** Sin webhook: lo normal en local y en los tests. */
  | { ok: false; reason: 'not_configured' }
  /** Slack contestó con un estado que no es 2xx. `detail` es su respuesta, recortada. */
  | { ok: false; reason: 'rejected'; status: number; detail: string }
  /** No hubo respuesta: la red falló o pasaron `timeoutMs`. */
  | { ok: false; reason: 'unreachable'; error: unknown };

export interface PostOptions {
  /** Por defecto, el `fetch` global. */
  fetch?: typeof fetch;
  /**
   * Cuánto se espera a Slack. Un aviso en `waitUntil` que no acaba gasta el
   * tiempo que el Worker tiene para todo lo demás. Por defecto, 10 s.
   */
  timeoutMs?: number;
}

const DEFAULT_TIMEOUT_MS = 10_000;
const MAX_DETAIL = 200;

/**
 * Manda `text` al canal del webhook. Sin webhook no hace nada y devuelve
 * `not_configured`. Es texto con el formato de Slack (`*negrita*`, enlaces
 * `<url|texto>`): lo que venga de fuera pasa antes por `escapeSlack`.
 */
export async function postToSlack(
  webhookUrl: string | undefined,
  text: string,
  { fetch: fetchImpl = fetch, timeoutMs = DEFAULT_TIMEOUT_MS }: PostOptions = {},
): Promise<SlackPost> {
  if (!webhookUrl) return { ok: false, reason: 'not_configured' };

  let response: Response;
  try {
    response = await fetchImpl(webhookUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ text }),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (error) {
    return { ok: false, reason: 'unreachable', error };
  }

  if (response.ok) return { ok: true };

  const detail = await response.text().catch(() => '');
  return { ok: false, reason: 'rejected', status: response.status, detail: detail.slice(0, MAX_DETAIL) };
}

/**
 * Slack lee `<!channel>`, `<@usuario>` y `<url|texto>` como órdenes. Lo que
 * escribe alguien de fuera va con esos tres caracteres escapados, como pide
 * su formato de mensajes; el `&` primero, para no escaparlo dos veces.
 */
export function escapeSlack(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}
