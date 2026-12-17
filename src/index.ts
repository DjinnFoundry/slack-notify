/**
 * Avisos a un canal de Slack por incoming webhook.
 *
 * La URL del webhook lleva dentro el canal y es la credencial, así que quien
 * avisa solo guarda un secreto y no maneja tokens. Lo que vuelve nunca la
 * contiene: un resultado se puede registrar o mandar a Sentry tal cual. Por
 * eso de un `fetch` que lanza solo se guarda el nombre del error: su mensaje
 * cita la URL entera cuando está mal escrita.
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
  /**
   * No hubo respuesta: la red falló, pasaron `timeoutMs` o la URL no es una
   * URL. `error` lleva el nombre del error original (`TimeoutError`,
   * `TypeError`) y nada de su mensaje.
   */
  | { ok: false; reason: 'unreachable'; error: Error };

export interface PostOptions {
  /** Por defecto, el `fetch` global. */
  fetch?: typeof fetch;
  /**
   * Cuánto se espera a Slack. Un aviso en `waitUntil` que no acaba gasta el
   * tiempo que el Worker tiene para todo lo demás. Por defecto, 10 s.
   */
  timeoutMs?: number;
}

/**
 * Un aviso con bloques de Block Kit (secciones, contexto, botones). `text` es
 * lo que sale en la notificación del móvil y donde no se pintan los bloques:
 * Slack lo pide junto a ellos.
 */
export interface SlackMessage {
  text: string;
  blocks?: readonly SlackBlock[];
}

/** Un bloque de Block Kit tal como lo describe Slack: el paquete no lo valida. */
export type SlackBlock = { type: string } & Record<string, unknown>;

const DEFAULT_TIMEOUT_MS = 10_000;
const MAX_DETAIL = 200;

/**
 * Manda el aviso al canal del webhook: un texto o un `SlackMessage` con
 * bloques. Sin webhook no hace nada y devuelve `not_configured`. Es texto con
 * el formato de Slack (`*negrita*`, enlaces `<url|texto>`): lo que venga de
 * fuera pasa antes por `escapeSlack`.
 */
export async function postToSlack(
  webhookUrl: string | undefined,
  message: string | SlackMessage,
  { fetch: fetchImpl = fetch, timeoutMs = DEFAULT_TIMEOUT_MS }: PostOptions = {},
): Promise<SlackPost> {
  if (!webhookUrl) return { ok: false, reason: 'not_configured' };

  let response: Response;
  try {
    response = await fetchImpl(webhookUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(typeof message === 'string' ? { text: message } : message),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (error) {
    return { ok: false, reason: 'unreachable', error: nameOnly(error) };
  }

  if (response.ok) return { ok: true };

  const detail = await response.text().catch(() => '');
  return { ok: false, reason: 'rejected', status: response.status, detail: detail.slice(0, MAX_DETAIL) };
}

function nameOnly(thrown: unknown): Error {
  const name = thrown instanceof Error ? thrown.name : 'Error';
  const error = new Error(name);
  error.name = name;
  return error;
}

/** Un aviso que no llegó, en una línea para un log o para Sentry. Sin la URL. */
export function describeSlackFailure(post: Exclude<SlackPost, { ok: true }>): string {
  switch (post.reason) {
    case 'not_configured':
      return 'Slack webhook not configured';
    case 'rejected':
      return `Slack answered ${post.status}: ${post.detail}`;
    case 'unreachable':
      return `Slack unreachable: ${post.error.name}`;
  }
}

/**
 * Slack lee `<!channel>`, `<@usuario>` y `<url|texto>` como órdenes. Lo que
 * escribe alguien de fuera va con esos tres caracteres escapados, como pide
 * su formato de mensajes; el `&` primero, para no escaparlo dos veces.
 */
export function escapeSlack(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}
