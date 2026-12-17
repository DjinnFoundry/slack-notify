import { describe, expect, it, vi } from 'vitest';
import { describeSlackFailure, escapeSlack, postToSlack } from './index.js';

const WEBHOOK = 'https://hooks.slack.com/services/T000/B000/secreto';

function answering(response: Response | (() => Promise<Response>)) {
  return vi.fn<typeof fetch>(async () => (typeof response === 'function' ? response() : response));
}

describe('postToSlack', () => {
  it.each([undefined, ''])('sin webhook (%j) no hace nada y lo dice', async (webhookUrl) => {
    const fetch = answering(new Response('ok'));

    await expect(postToSlack(webhookUrl, 'hola', { fetch })).resolves.toEqual({ ok: false, reason: 'not_configured' });
    expect(fetch).not.toHaveBeenCalled();
  });

  it('manda el texto en un POST JSON al webhook', async () => {
    const fetch = answering(new Response('ok'));

    await expect(postToSlack(WEBHOOK, '*Alta nueva*', { fetch })).resolves.toEqual({ ok: true });

    expect(fetch).toHaveBeenCalledTimes(1);
    const [url, init] = fetch.mock.calls[0]!;
    expect(url).toBe(WEBHOOK);
    expect(init?.method).toBe('POST');
    expect(new Headers(init?.headers).get('content-type')).toBe('application/json');
    expect(JSON.parse(String(init?.body))).toEqual({ text: '*Alta nueva*' });
    expect(init?.signal).toBeInstanceOf(AbortSignal);
  });

  it('manda un mensaje con bloques de Block Kit y su texto de respaldo', async () => {
    const fetch = answering(new Response('ok'));
    const blocks = [
      { type: 'section', text: { type: 'mrkdwn', text: '*Alta nueva*' } },
      { type: 'actions', elements: [{ type: 'button', text: { type: 'plain_text', text: 'Abrir' }, url: 'https://example.com/admin' }] },
    ];

    await expect(postToSlack(WEBHOOK, { text: 'Alta nueva', blocks }, { fetch })).resolves.toEqual({ ok: true });

    expect(JSON.parse(String(fetch.mock.calls[0]![1]?.body))).toEqual({ text: 'Alta nueva', blocks });
  });

  it('un mensaje sin bloques sale igual que el texto solo', async () => {
    const fetch = answering(new Response('ok'));

    await postToSlack(WEBHOOK, { text: 'Alta nueva' }, { fetch });

    expect(JSON.parse(String(fetch.mock.calls[0]![1]?.body))).toEqual({ text: 'Alta nueva' });
  });

  it('usa el fetch global si no se le da otro', async () => {
    const fetch = answering(new Response('ok'));
    vi.stubGlobal('fetch', fetch);
    try {
      await expect(postToSlack(WEBHOOK, 'hola')).resolves.toEqual({ ok: true });
      expect(fetch).toHaveBeenCalledTimes(1);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('devuelve el estado y lo que contesta Slack cuando rechaza el aviso', async () => {
    const fetch = answering(new Response('no_service', { status: 404 }));

    await expect(postToSlack(WEBHOOK, 'hola', { fetch })).resolves.toEqual({
      ok: false,
      reason: 'rejected',
      status: 404,
      detail: 'no_service',
    });
  });

  it('recorta la respuesta de Slack a 200 caracteres', async () => {
    const fetch = answering(new Response('x'.repeat(500), { status: 500 }));

    const post = await postToSlack(WEBHOOK, 'hola', { fetch });

    expect(post).toMatchObject({ ok: false, reason: 'rejected', status: 500 });
    expect(post.ok === false && post.reason === 'rejected' && post.detail).toHaveLength(200);
  });

  it('un rechazo cuyo cuerpo no se puede leer queda sin detalle', async () => {
    const response = new Response('roto', { status: 502 });
    vi.spyOn(response, 'text').mockRejectedValue(new Error('cuerpo cortado'));

    await expect(postToSlack(WEBHOOK, 'hola', { fetch: answering(response) })).resolves.toEqual({
      ok: false,
      reason: 'rejected',
      status: 502,
      detail: '',
    });
  });

  it('nunca lanza: un fallo de red vuelve como resultado con su error', async () => {
    const error = new TypeError('Network connection lost');
    const failing = vi.fn<typeof fetch>(async () => {
      throw error;
    });

    const post = await postToSlack(WEBHOOK, 'hola', { fetch: failing });

    expect(post).toMatchObject({ ok: false, reason: 'unreachable' });
    expect(post.ok === false && post.reason === 'unreachable' && post.error.name).toBe(error.name);
  });

  it('corta un Slack que no contesta a los timeoutMs', async () => {
    const hanging = vi.fn<typeof fetch>((_url, init) => new Promise((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => reject(init.signal?.reason));
    }));

    const post = await postToSlack(WEBHOOK, 'hola', { fetch: hanging, timeoutMs: 5 });

    expect(post).toMatchObject({ ok: false, reason: 'unreachable' });
    expect(post.ok === false && post.reason === 'unreachable' && post.error.name).toBe('TimeoutError');
  });

  it('el resultado nunca lleva la URL del webhook, que es la credencial', async () => {
    const results = await Promise.all([
      postToSlack(WEBHOOK, 'hola', { fetch: answering(new Response('invalid_token', { status: 403 })) }),
      postToSlack(WEBHOOK, 'hola', { fetch: answering(new Response('ok')) }),
      postToSlack(undefined, 'hola'),
    ]);

    expect(JSON.stringify(results)).not.toContain('hooks.slack.com');
  });
});

describe('escapeSlack', () => {
  it('escapa los tres caracteres que Slack interpreta como control', () => {
    expect(escapeSlack('<!channel> & <@U123|alguien> > fin')).toBe(
      '&lt;!channel&gt; &amp; &lt;@U123|alguien&gt; &gt; fin',
    );
  });

  it('escapa el & antes que el resto, sin escaparlo dos veces', () => {
    expect(escapeSlack('&lt;')).toBe('&amp;lt;');
  });
});

describe('postToSlack, cuando fetch lanza', () => {
  it('una URL mal escrita no sale en el error: fetch la cita entera en su mensaje', async () => {
    const malformed = ` ${WEBHOOK}"`;
    const quoting = vi.fn<typeof fetch>(async (url) => {
      throw new TypeError(`Failed to parse URL from ${String(url)}`);
    });

    const post = await postToSlack(malformed, 'hola', { fetch: quoting });

    if (post.ok || post.reason !== 'unreachable') throw new Error('se esperaba unreachable');
    expect(post.error.name).toBe('TypeError');
    expect(JSON.stringify(post) + post.error.message + String(post.error.stack)).not.toContain('hooks.slack.com');
    expect(describeSlackFailure(post)).toBe('Slack unreachable: TypeError');
  });

  it('lo que lanza fetch sin ser un Error queda como Error sin su texto', async () => {
    const throwing = vi.fn<typeof fetch>(async () => {
      throw `boom ${WEBHOOK}`;
    });

    const post = await postToSlack(WEBHOOK, 'hola', { fetch: throwing });

    expect(post.ok === false && post.reason === 'unreachable' && post.error.message).toBe('Error');
  });
});

describe('describeSlackFailure', () => {
  it('dice qué contestó Slack', () => {
    expect(describeSlackFailure({ ok: false, reason: 'rejected', status: 404, detail: 'no_service' })).toBe('Slack answered 404: no_service');
  });

  it('dice por qué no hubo respuesta, con el nombre del error', () => {
    const error = new Error('TimeoutError');
    error.name = 'TimeoutError';
    expect(describeSlackFailure({ ok: false, reason: 'unreachable', error })).toBe('Slack unreachable: TimeoutError');
  });

  it('dice que no hay webhook', () => {
    expect(describeSlackFailure({ ok: false, reason: 'not_configured' })).toBe('Slack webhook not configured');
  });
});
