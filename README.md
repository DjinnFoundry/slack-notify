# @djinnfoundry/slack-notify

Avisos del estudio a un canal de Slack por incoming webhook.

## Por qué existe

Varios Workers del estudio mandaban el mismo `POST {text}` a un webhook de
Slack, escrito a mano en cada uno y con fallos distintos: sin tiempo máximo, un
`false` que no dice qué falló, o una promesa de `waitUntil` que se rechaza sin
que nadie lo vea. El paquete es una función que nunca lanza, con tiempo máximo,
y que devuelve qué pasó sin incluir la URL del webhook, que es la credencial.

## Uso

```ts
import { postToSlack, escapeSlack, describeSlackFailure } from '@djinnfoundry/slack-notify';

const post = await postToSlack(env.SLACK_WEBHOOK_URL, `*Alta nueva* — ${escapeSlack(empresa)}`);
if (!post.ok && post.reason !== 'not_configured') console.error(describeSlackFailure(post));
```

Un aviso con botones o varias secciones va con bloques de
[Block Kit](https://docs.slack.dev/block-kit/). `text` es lo que sale en la
notificación y donde los bloques no se pintan:

```ts
await postToSlack(env.SLACK_WEBHOOK_URL, {
  text: 'Alta nueva. Panel: https://app.example.com/admin',
  blocks: [
    { type: 'section', text: { type: 'mrkdwn', text: '*Alta nueva*' } },
    { type: 'actions', elements: [{ type: 'button', text: { type: 'plain_text', text: 'Abrir el panel' }, url: 'https://app.example.com/admin' }] },
  ],
});
```

En un Worker, el aviso va en `ctx.waitUntil` para no retrasar la respuesta:

```ts
ctx.waitUntil(postToSlack(env.SLACK_WEBHOOK_URL, 'Alta nueva.').then(report));
```

| Resultado | Cuándo |
|---|---|
| `{ ok: true }` | Slack aceptó el aviso |
| `{ ok: false, reason: 'not_configured' }` | sin webhook; no se llamó a nadie. Es lo que quieren local y los tests |
| `{ ok: false, reason: 'rejected', status, detail }` | Slack contestó con un estado que no es 2xx; `detail` es su respuesta (`no_service`, `invalid_token`…), recortada a 200 caracteres |
| `{ ok: false, reason: 'unreachable', error }` | fallo de red, URL mal escrita, o pasaron `timeoutMs` (10 s por defecto). `error` lleva solo el nombre del error original: el mensaje de `fetch` cita la URL cuando no la entiende |

Opciones: `fetch` (para los tests) y `timeoutMs`.

`describeSlackFailure(post)` da el fallo en una línea para un log o para Sentry
(`Slack answered 404: no_service`, `Slack unreachable: TimeoutError`).

`escapeSlack` escapa `&`, `<` y `>`, que Slack lee como menciones (`<!channel>`)
y enlaces. Todo texto que venga de fuera pasa por ella.

## Qué no hace

- **Bot token y `chat.postMessage`.** Un webhook vale para un canal fijo, que es
  el caso de todos los consumidores.
- **Datos de personas.** El paquete no mira el texto: quien avisa decide qué
  manda. Lo prudente es avisar de que pasó algo, no de quién.

## Secreto

Cada consumidor guarda la URL del webhook como secreto (en un Worker,
`wrangler secret put SLACK_WEBHOOK_URL`) y nunca en el repositorio.

## La cuarentena de 4 días

Como `@djinnfoundry/sentry-budget`: cada repo consumidor exime solo el scope
propio.

```yaml
# pnpm-workspace.yaml
minimumReleaseAgeExclude:
  - '@djinnfoundry/*'
```

## Publicar

```
pnpm version patch   # o minor / major
git push --follow-tags
```

El tag dispara `.github/workflows/publish.yml`, que pasa typecheck, tests y
build y publica con trusted publishing (OIDC), sin `NPM_TOKEN`.

La primera versión no puede ir así: el publicador de confianza se declara en los
ajustes de un paquete que ya existe en npm. La 1.0.0 se publica a mano, con una
sesión de npm de la organización, y después se declara el publicador
(`DjinnFoundry/slack-notify`, workflow `publish.yml`) en npmjs.com.

Los consumidores fijan versión exacta:

```
pnpm add @djinnfoundry/slack-notify@1.0.0
```

## Licencia

MIT.
