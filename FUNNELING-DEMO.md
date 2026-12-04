# Eleve · Motor de links (rama `feature/funneling-v2`)

Sustituye al prototipo anterior (`l.html`, que mostraba los destinos en la página). No se fusiona con `main` sin revisar el paso a producción (ver más abajo).

## Cómo funciona

```
Visitante ──▶ dominio-modelo.com/igcuenta1        (middleware.js → api/page.mjs)
              · la página se genera en el servidor
              · el HTML NO contiene ningún destino; cada botón apunta a /go/<token firmado>
              · se registra la visita (cuenta, app de origen, dispositivo, país, visitante único diario)
         ──▶ pulsa el botón (+18 si toca)
              · si viene de Instagram/Threads/TikTok/X… se intenta abrir Safari/Chrome
                (instagram://extbrowser, barcelona://extbrowser, intent:// en Android, x-safari-https en iOS)
                y si no se abre se muestra una ayuda con "Continuar aquí"
              · Cloudflare Turnstile invisible: la persona normal no ve nada; a un bot se le pide la casilla
         ──▶ /go/<token>                           (api/go.mjs)
              · firma HMAC + caducidad 6 h; botón protegido ⇒ exige Turnstile válido
              · registra el clic (deduplicado por visita y botón; los reintentos < 5 s no suman)
              · 302 al destino (tracking link de OnlyFans). Sin verificación no hay destino.
```

Todo el mundo, incluidos los rastreadores de Meta, recibe la misma página honesta (aviso +18 o landing). No hay páginas señuelo ni contenido distinto según quién visite: lo único que cambia es que el destino solo se entrega a quien pasa la verificación.

## Piezas

| Archivo | Qué hace |
|---|---|
| `middleware.js` | En dominios de modelos solo deja pasar `/`, `/<ruta>`, `/go/…` y `robots.txt`. El CRM, `config.js` y el resto del repo devuelven 404. En `*.vercel.app` (y `CRM_HOSTS`) todo sigue igual. |
| `api/page.mjs` | Genera la landing (Social o Direct 18+). |
| `api/go.mjs` | Verificación + redirección. |
| `api/_lb.mjs` | Código compartido (firma, Turnstile, clasificación de visitantes, estilos). |
| `supabase/links_v2.sql` | RPC `lb_page`, `lb_visit`, `lb_go`, `lb_block` (exigen la clave de servidor) y `staging_link_stats` ampliada. |

## Variables de entorno (Vercel → Settings → Environment Variables)

| Variable | Para qué |
|---|---|
| `LB_SUPABASE_URL` | URL del proyecto de Supabase. |
| `LB_SUPABASE_KEY` (o `LB_STAGING_PUBLISHABLE_KEY`) | Clave pública de Supabase. |
| `LB_SERVER_KEY` | Clave de servidor; su hash SHA-256 va en `lb_server_keys`. Sin ella las RPC no devuelven nada. |
| `LB_SIGNING_SECRET` | Firma de los tokens `/go` y hash diario de visitantes. |
| `TURNSTILE_SITE_KEY`, `TURNSTILE_SECRET` | Cloudflare Turnstile. En Preview están las claves de prueba oficiales (siempre pasan). |
| `CRM_HOSTS` | Opcional: dominios propios del CRM (separados por comas) que no deben tratarse como dominio de modelo. |

## Métricas (`staging_link_stats`)

Por página, cuenta y día: `visits` (sin bots ni reaperturas), `uniques` (visitantes únicos estimados con un hash diario no reversible), `in_app_visits`, `escapes` (reaperturas en el navegador), `clicked_visits`, `clicks` (deduplicados), `clicks_total` (incluye repeticiones), `main_clicks` (a OnlyFans, verificados), `clicks_b` (A/B), `bots` (visitas de bots + intentos bloqueados) y `button_clicks` por identificador estable de botón.

Los clics **no son suscripciones**: las conversiones de OnlyFans se cruzan aparte con los tracking links.

## Pendiente antes de producción

1. Crear el widget real de Turnstile en Cloudflare con los dominios de las modelos y poner sus claves en Production.
2. Aplicar `links.sql` + `links_v2.sql` en el Supabase de producción y registrar el hash de `LB_SERVER_KEY`.
3. `config.js` de esta rama está vacío a propósito (staging lo genera `scripts/preview.mjs`): al fusionar, conservar el `config.js` de `main`.
