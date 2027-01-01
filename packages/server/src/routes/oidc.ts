import type { FastifyInstance, FastifyRequest } from 'fastify';
import { and, desc, eq, isNull, sql } from 'drizzle-orm';
import { getDb, schema } from '../db/index.js';
import { config } from '../config.js';
import { authenticate, requireAdmin, signJwt } from '../utils/auth.js';
import { generateSnowflake } from '../utils/snowflake.js';
import { sanitizeUser } from '../utils/sanitize.js';
import { sendError } from '../utils/httpErrors.js';
import { autoBanEvadingAccount, isUserSourceOfActiveIpBan } from '../utils/ipBans.js';
import { collectProfileBroadcastTargetIds } from '../utils/userDeletion.js';
import { connectionManager } from '../ws/handler.js';
import {
  completeOidcHandoff,
  consumeAdminOidcLinkToken,
  consumeOidcAuthState,
  consumeOidcHandoffConfirmation,
  consumeOidcLoginTicket,
  createAdminOidcLinkToken,
  createOidcAuthState,
  createOidcHandoff,
  createOidcHandoffConfirmation,
  createOidcLoginTicket,
  extractOidcGroups,
  failOidcHandoff,
  fetchOidcDiscovery,
  hasActiveOidcHandoff,
  isOidcConfigured,
  matchesAdminGroups,
  normalizeIssuer,
  pollOidcHandoff,
  resolveOidcRedirectUri,
  resolvePublicBaseOrigin,
  sanitizeOidcUsername,
  syncOidcAvatar,
  verifyIdToken,
  type OidcClaims,
} from '../utils/oidc.js';
import {
  AVATAR_COLORS,
  type AdminOidcConfigResponse,
  type AdminOidcLinkRequest,
  type AdminOidcLinkTokenResponse,
  type AdminOidcUsersResponse,
  type AuthResponse,
  type SyncOidcAvatarResponse,
  type UserOidcStatusResponse,
} from '@backspace/shared';

function inferRequestOrigin(request: FastifyRequest): string | undefined {
  const proto = request.protocol || 'http';
  const host = request.headers.host;
  if (!host) return undefined;
  return `${proto}://${host}`;
}

function pickUniqueUsername(rawCandidate: string): string {
  const db = getDb();
  const base = sanitizeOidcUsername(rawCandidate);
  const existing = db.select({ id: schema.users.id })
    .from(schema.users)
    .where(eq(schema.users.username, base))
    .get();
  if (!existing) return base;

  for (let suffix = 2; suffix < 9999; suffix++) {
    const candidate = `${base.slice(0, 26)}_${suffix}`;
    const taken = db.select({ id: schema.users.id })
      .from(schema.users)
      .where(eq(schema.users.username, candidate))
      .get();
    if (!taken) return candidate;
  }
  return `${base.slice(0, 20)}_${Date.now().toString(36).slice(-5)}`;
}

function syncAdminRoleFromOidc(userId: string, claims: Record<string, unknown>): boolean {
  if (config.oidc.adminGroups.length === 0) return false;
  const db = getDb();
  const user = db.select().from(schema.users).where(eq(schema.users.id, userId)).get();
  if (!user || user.isDeleted === 1 || user.homeInstance) return false;

  const userGroups = extractOidcGroups(claims, config.oidc.groupsClaim);
  const shouldBeAdmin = matchesAdminGroups(userGroups, config.oidc.adminGroups);
  const currentlyAdmin = user.isAdmin === 1;

  if (shouldBeAdmin === currentlyAdmin) return false;

  // Never demote the last active admin of the instance.
  if (!shouldBeAdmin && currentlyAdmin) {
    const adminCount = db.select({ count: sql<number>`count(*)` })
      .from(schema.users)
      .where(and(eq(schema.users.isAdmin, 1), eq(schema.users.isDeleted, 0)))
      .get();
    if ((adminCount?.count ?? 0) <= 1) {
      return false;
    }
  }

  db.update(schema.users)
    .set({ isAdmin: shouldBeAdmin ? 1 : 0 })
    .where(eq(schema.users.id, userId))
    .run();

  const updated = db.select().from(schema.users).where(eq(schema.users.id, userId)).get();
  if (updated) {
    connectionManager.sendToUser(userId, {
      type: 'user_updated',
      user: sanitizeUser(updated),
    });
  }
  return true;
}

export async function oidcRoutes(app: FastifyInstance): Promise<void> {
  // Parse application/x-www-form-urlencoded inside OIDC routes so the handoff
  // confirmation POST form works under strict CSP without any inline script.
  app.addContentTypeParser('application/x-www-form-urlencoded', { parseAs: 'string' }, (_req, body, done) => {
    try {
      const params = new URLSearchParams(typeof body === 'string' ? body : String(body ?? ''));
      const out: Record<string, string> = {};
      for (const [k, v] of params.entries()) out[k] = v;
      done(null, out);
    } catch (err) {
      done(err as Error);
    }
  });

  // ─── Public OIDC Flow ────────────────────────────────────────────────────

  app.post('/api/auth/oidc/handoff', {
    config: {
      rateLimit: {
        max: 30,
        timeWindow: '5 minutes',
        keyGenerator: (request: FastifyRequest) => request.ip,
      },
    },
  }, async (_request, reply) => {
    if (!isOidcConfigured()) {
      return reply.code(404).send({ error: 'oidc_not_configured' });
    }
    const handoff = createOidcHandoff();
    return reply.code(200).header('Cache-Control', 'no-store').send(handoff);
  });

  app.get<{
    Params: { handoffId: string };
    Querystring: { token?: string };
  }>('/api/auth/oidc/handoff/:handoffId', {
    config: {
      rateLimit: {
        max: 240,
        timeWindow: '5 minutes',
        keyGenerator: (request: FastifyRequest) => request.ip,
      },
    },
  }, async (request, reply) => {
    const { handoffId } = request.params;
    const token = request.query.token;
    if (!handoffId || !token) {
      return reply.code(400).send({ error: 'invalid_handoff_request' });
    }
    const result = pollOidcHandoff(handoffId, token);
    if (!result) {
      return reply.code(404).header('Cache-Control', 'no-store').send({ status: 'expired' });
    }
    return reply.code(200).header('Cache-Control', 'no-store').send(result);
  });

  const renderHandoffConfirmHtml = (opts: {
    isPt: boolean;
    username: string;
    confirmToken: string;
    errorMessage?: string;
  }): string => {
    const safeUser = opts.username
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
    const heading = opts.isPt ? 'Confirmar login no aplicativo' : 'Confirm sign-in to the app';
    const subtitle = opts.isPt
      ? `Você está prestes a conectar a conta <strong>@${safeUser}</strong> no aplicativo Balacopapo. Digite o código de 8 caracteres exibido no aplicativo para confirmar. <strong>Nunca</strong> digite um código enviado por outra pessoa.`
      : `You are about to sign in as <strong>@${safeUser}</strong> in the Balacopapo app. Enter the 8-character code displayed in your app to confirm. <strong>Never</strong> enter a code sent to you by someone else.`;
    const codeLabel = opts.isPt ? 'Código exibido no aplicativo' : 'Code shown in the app';
    const approveLabel = opts.isPt ? 'Confirmar e conectar aplicativo' : 'Confirm and sign in to app';
    const cancelLabel = opts.isPt ? 'Cancelar' : 'Cancel';
    const errBlock = opts.errorMessage
      ? `<div class="err">${opts.errorMessage.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')}</div>`
      : '';
    return `<!doctype html>
<html lang="${opts.isPt ? 'pt-BR' : 'en'}">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>Balacopapo</title>
  <style>
    body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#0f1117;color:#e5e7eb;font-family:system-ui,-apple-system,sans-serif;padding:24px}
    .card{max-width:440px;width:100%;background:#181b24;border:1px solid rgba(255,255,255,.08);border-radius:14px;padding:32px 28px;text-align:center}
    h1{margin:0 0 12px;font-size:20px;font-weight:700}
    p{margin:0 0 20px;font-size:14px;color:#9ca3af;line-height:1.55}
    strong{color:#f3f4f6}
    .err{margin:0 0 16px;padding:10px 12px;border-radius:8px;background:rgba(244,63,94,.14);border:1px solid rgba(244,63,94,.35);color:#fda4af;font-size:13px}
    label{display:block;text-align:left;font-size:12px;font-weight:600;color:#d1d5db;margin-bottom:6px}
    input[type="text"]{width:100%;box-sizing:border-box;padding:12px 14px;margin-bottom:14px;border-radius:8px;border:1px solid rgba(255,255,255,.16);background:#0f1117;color:#f9fafb;font-size:18px;font-weight:700;letter-spacing:.18em;text-align:center;text-transform:uppercase;font-family:ui-monospace,SFMono-Regular,Menlo,monospace}
    .actions{display:flex;flex-direction:column;gap:10px}
    .btn{width:100%;padding:12px 16px;border-radius:8px;border:none;background:#7c3aed;color:#fff;font-weight:600;font-size:14px;cursor:pointer}
    .btn:hover{background:#6d28d9}
    .cancel{width:100%;padding:10px 16px;border-radius:8px;border:1px solid rgba(255,255,255,.14);background:transparent;color:#d1d5db;font-weight:500;font-size:13px;cursor:pointer}
    .cancel:hover{background:rgba(255,255,255,.06)}
  </style>
</head>
<body>
  <div class="card">
    <h1>${heading}</h1>
    <p>${subtitle}</p>
    ${errBlock}
    <div class="actions">
      <form method="POST" action="/api/auth/oidc/handoff/confirm">
        <input type="hidden" name="confirmToken" value="${opts.confirmToken}" />
        <input type="hidden" name="action" value="approve" />
        <label for="userCode">${codeLabel}</label>
        <input id="userCode" name="userCode" type="text" required maxlength="16" autocomplete="one-time-code" autocapitalize="characters" spellcheck="false" inputmode="text" placeholder="XXXX-XXXX" autofocus />
        <button class="btn" type="submit">${approveLabel}</button>
      </form>
      <form method="POST" action="/api/auth/oidc/handoff/confirm">
        <input type="hidden" name="confirmToken" value="${opts.confirmToken}" />
        <input type="hidden" name="action" value="cancel" />
        <button class="cancel" type="submit">${cancelLabel}</button>
      </form>
    </div>
  </div>
</body>
</html>`;
  };

  app.post<{ Body: { confirmToken?: string; userCode?: string; action?: string } }>('/api/auth/oidc/handoff/confirm', {
    config: {
      rateLimit: {
        max: 30,
        timeWindow: '5 minutes',
        keyGenerator: (request: FastifyRequest) => request.ip,
      },
    },
  }, async (request, reply) => {
    const confirmToken = typeof request.body?.confirmToken === 'string' ? request.body.confirmToken : '';
    const userCode = typeof request.body?.userCode === 'string' ? request.body.userCode : '';
    const action = request.body?.action === 'cancel' ? 'cancel' : 'approve';
    const isPt = /\bpt\b/i.test(String(request.headers['accept-language'] ?? ''));

    // Security (CRIT-3): verify the RFC 8628 user verification code shown in the
    // app alongside the one-time confirmToken — zero cookies, preserves the
    // server's strict cookie-free CORS invariant (`cors-posture.test.ts`).
    const confirmed = consumeOidcHandoffConfirmation(confirmToken, userCode, action);

    if (!confirmed.ok) {
      if (confirmed.reason === 'invalid_code' && confirmed.username) {
        const errMsg = isPt
          ? `Código incorreto. Verifique o código no aplicativo (${confirmed.remainingAttempts} tentativa(s) restante(s)).`
          : `Incorrect code. Check the code shown in your app (${confirmed.remainingAttempts} attempt(s) remaining).`;
        return reply
          .code(400)
          .header('Content-Type', 'text/html; charset=utf-8')
          .header('Cache-Control', 'no-store')
          .send(renderHandoffConfirmHtml({
            isPt,
            username: confirmed.username,
            confirmToken,
            errorMessage: errMsg,
          }));
      }
      const title = isPt ? 'Sessão expirada ou inválida' : 'Session expired or invalid';
      const msg = isPt
        ? 'Esta solicitação de login expirou ou já foi utilizada. Tente entrar novamente pelo aplicativo.'
        : 'This sign-in request has expired or was already used. Please try signing in again from the app.';
      const html = `<!doctype html><html lang="${isPt ? 'pt-BR' : 'en'}"><head><meta charset="utf-8"/><meta name="viewport" content="width=device-width,initial-scale=1"/><title>Balacopapo</title><style>body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#0f1117;color:#e5e7eb;font-family:system-ui,-apple-system,sans-serif;padding:24px}.card{max-width:420px;width:100%;background:#181b24;border:1px solid rgba(255,255,255,.08);border-radius:14px;padding:32px 28px;text-align:center}h1{margin:0 0 10px;font-size:20px}p{margin:0;font-size:14px;color:#9ca3af;line-height:1.55}</style></head><body><div class="card"><h1>${title}</h1><p>${msg}</p></div></body></html>`;
      return reply
        .code(400)
        .header('Content-Type', 'text/html; charset=utf-8')
        .header('Cache-Control', 'no-store')
        .send(html);
    }

    if (action === 'cancel') {
      failOidcHandoff(confirmed.handoffId, 'user_cancelled');
      const title = isPt ? 'Login cancelado' : 'Sign-in cancelled';
      const msg = isPt
        ? 'O acesso ao aplicativo foi cancelado. Você pode fechar esta aba com segurança.'
        : 'App sign-in was cancelled. You can safely close this tab.';
      const html = `<!doctype html><html lang="${isPt ? 'pt-BR' : 'en'}"><head><meta charset="utf-8"/><meta name="viewport" content="width=device-width,initial-scale=1"/><title>Balacopapo</title><style>body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#0f1117;color:#e5e7eb;font-family:system-ui,-apple-system,sans-serif;padding:24px}.card{max-width:420px;width:100%;background:#181b24;border:1px solid rgba(255,255,255,.08);border-radius:14px;padding:32px 28px;text-align:center}h1{margin:0 0 10px;font-size:20px}p{margin:0;font-size:14px;color:#9ca3af;line-height:1.55}</style></head><body><div class="card"><h1>${title}</h1><p>${msg}</p></div></body></html>`;
      return reply
        .code(200)
        .header('Content-Type', 'text/html; charset=utf-8')
        .header('Cache-Control', 'no-store')
        .send(html);
    }

    const appTicket = createOidcLoginTicket(confirmed.userId);
    const browserTicket = createOidcLoginTicket(confirmed.userId);
    completeOidcHandoff(confirmed.handoffId, {
      ticket: appTicket,
      redirect: confirmed.redirect,
    });
    const webParams = new URLSearchParams();
    webParams.set('oidc_ticket', browserTicket);
    if (confirmed.redirect && confirmed.redirect !== '/channels/@me') {
      webParams.set('redirect', confirmed.redirect);
    }
    const webFallback = `/auth/callback?${webParams.toString()}`;
    const heading = isPt ? 'Login concluído!' : 'Authentication complete!';
    const subtitle = isPt
      ? 'Volte para o aplicativo Balacopapo — sua conta já está sendo conectada automaticamente. Você já pode fechar esta aba.'
      : 'Return to the Balacopapo app — your account is signing in automatically. You can close this tab now.';
    const fallbackLabel = isPt ? 'Ou continuar aqui no navegador' : 'Or continue here in the browser';
    const html = `<!doctype html>
<html lang="${isPt ? 'pt-BR' : 'en'}">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>Balacopapo</title>
  <style>
    body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#0f1117;color:#e5e7eb;font-family:system-ui,-apple-system,sans-serif;padding:24px}
    .card{max-width:420px;width:100%;background:#181b24;border:1px solid rgba(255,255,255,.08);border-radius:14px;padding:32px 28px;text-align:center}
    .icon{width:52px;height:52px;margin:0 auto 16px;border-radius:999px;background:rgba(16,185,129,.15);color:#34d399;display:flex;align-items:center;justify-content:center}
    h1{margin:0 0 10px;font-size:20px;font-weight:700}
    p{margin:0 0 22px;font-size:14px;color:#9ca3af;line-height:1.55}
    .sub{display:inline-block;padding:10px 16px;border-radius:8px;border:1px solid rgba(255,255,255,.12);color:#d1d5db;text-decoration:none;font-size:13px;font-weight:500}
    .sub:hover{background:rgba(255,255,255,.06)}
  </style>
</head>
<body>
  <div class="card">
    <div class="icon">
      <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>
    </div>
    <h1>${heading}</h1>
    <p>${subtitle}</p>
    <a class="sub" href="${webFallback}">${fallbackLabel}</a>
  </div>
</body>
</html>`;
    return reply
      .code(200)
      .header('Content-Type', 'text/html; charset=utf-8')
      .header('Cache-Control', 'no-store')
      .send(html);
  });

  app.get<{
    Querystring: { redirect?: string; client?: string; linkToken?: string; handoff?: string };
  }>('/api/auth/oidc/start', {
    config: {
      rateLimit: {
        max: 30,
        timeWindow: '5 minutes',
        keyGenerator: (request: FastifyRequest) => request.ip,
      },
    },
  }, async (request, reply) => {
    if (!isOidcConfigured() || !config.oidc.issuerUrl || !config.oidc.clientId) {
      return reply.redirect('/login?oidc_error=not_configured');
    }

    let linkUserId: string | null = null;
    if (request.query.linkToken) {
      linkUserId = consumeAdminOidcLinkToken(request.query.linkToken);
      if (!linkUserId) {
        return reply.redirect('/login?oidc_error=link_expired');
      }
    }

    const clientParam = request.query.client;
    const client: 'web' | 'desktop' | 'mobile' =
      clientParam === 'desktop' || clientParam === 'mobile' ? clientParam : 'web';

    const handoffId = request.query.handoff && hasActiveOidcHandoff(request.query.handoff)
      ? request.query.handoff
      : null;

    try {
      const discovery = await fetchOidcDiscovery(config.oidc.issuerUrl);
      const redirectUri = resolveOidcRedirectUri(inferRequestOrigin(request));
      const { state, nonce, codeChallenge } = createOidcAuthState({
        redirect: request.query.redirect,
        client,
        linkUserId,
        handoffId,
      });

      const authUrl = new URL(discovery.authorization_endpoint);
      authUrl.searchParams.set('response_type', 'code');
      authUrl.searchParams.set('client_id', config.oidc.clientId);
      authUrl.searchParams.set('redirect_uri', redirectUri);
      authUrl.searchParams.set('scope', config.oidc.scopes);
      authUrl.searchParams.set('state', state);
      authUrl.searchParams.set('nonce', nonce);
      authUrl.searchParams.set('code_challenge', codeChallenge);
      authUrl.searchParams.set('code_challenge_method', 'S256');

      return reply.redirect(authUrl.toString());
    } catch (err) {
      request.log.error({ err }, 'OIDC start failed');
      return reply.redirect('/login?oidc_error=provider_unreachable');
    }
  });

  app.get<{
    Querystring: { code?: string; state?: string; error?: string; error_description?: string };
  }>('/api/auth/oidc/callback', {
    config: {
      rateLimit: {
        max: 30,
        timeWindow: '5 minutes',
        keyGenerator: (request: FastifyRequest) => request.ip,
      },
    },
  }, async (request, reply) => {
    if (!isOidcConfigured() || !config.oidc.issuerUrl || !config.oidc.clientId) {
      return reply.redirect('/login?oidc_error=not_configured');
    }

    if (request.query.error) {
      request.log.warn({ oidcError: request.query.error, desc: request.query.error_description }, 'OIDC provider returned error');
      return reply.redirect('/login?oidc_error=provider_denied');
    }

    const { code, state } = request.query;
    if (!code || !state) {
      return reply.redirect('/login?oidc_error=invalid_callback');
    }

    const pending = consumeOidcAuthState(state);
    if (!pending) {
      return reply.redirect('/login?oidc_error=state_expired');
    }

    try {
      const discovery = await fetchOidcDiscovery(config.oidc.issuerUrl);
      const redirectUri = resolveOidcRedirectUri(inferRequestOrigin(request));

      const tokenBody = new URLSearchParams();
      tokenBody.set('grant_type', 'authorization_code');
      tokenBody.set('code', code);
      tokenBody.set('redirect_uri', redirectUri);
      tokenBody.set('client_id', config.oidc.clientId);
      tokenBody.set('code_verifier', pending.codeVerifier);
      if (config.oidc.clientSecret) {
        tokenBody.set('client_secret', config.oidc.clientSecret);
      }

      const tokenRes = await fetch(discovery.token_endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          Accept: 'application/json',
        },
        body: tokenBody.toString(),
        signal: AbortSignal.timeout(10_000),
      });

      if (!tokenRes.ok) {
        const text = await tokenRes.text().catch(() => '');
        request.log.error({ status: tokenRes.status, body: text.slice(0, 300) }, 'OIDC token exchange failed');
        if (pending.handoffId) failOidcHandoff(pending.handoffId, 'token_exchange_failed');
        return reply.redirect('/login?oidc_error=token_exchange_failed');
      }

      const tokenData = (await tokenRes.json()) as {
        id_token?: string;
        access_token?: string;
      };

      if (!tokenData.id_token) {
        if (pending.handoffId) failOidcHandoff(pending.handoffId, 'missing_id_token');
        return reply.redirect('/login?oidc_error=missing_id_token');
      }

      const idClaims = await verifyIdToken(tokenData.id_token, {
        issuer: discovery.issuer,
        clientId: config.oidc.clientId,
        nonce: pending.nonce,
        jwksUri: discovery.jwks_uri,
      });

      let mergedClaims: OidcClaims = { ...idClaims };
      if (discovery.userinfo_endpoint && tokenData.access_token) {
        try {
          const uiRes = await fetch(discovery.userinfo_endpoint, {
            headers: {
              Authorization: `Bearer ${tokenData.access_token}`,
              Accept: 'application/json',
              'Cache-Control': 'no-cache',
            },
            signal: AbortSignal.timeout(6000),
          });
          if (uiRes.ok) {
            const uiData = (await uiRes.json()) as Record<string, unknown>;
            const uiPic = (uiData.picture ?? uiData.avatar_url ?? uiData.avatar) as string | undefined;
            const idPic = (idClaims.picture ?? (idClaims as Record<string, unknown>).avatar_url ?? (idClaims as Record<string, unknown>).avatar) as string | undefined;
            mergedClaims = { ...uiData, ...idClaims, picture: uiPic ?? idPic };
            // Merge groups/roles from both id_token and userinfo so neither is lost.
            const combinedGroups = new Set([
              ...extractOidcGroups(idClaims, config.oidc.groupsClaim),
              ...extractOidcGroups(uiData, config.oidc.groupsClaim),
            ]);
            if (combinedGroups.size > 0) {
              mergedClaims[config.oidc.groupsClaim] = Array.from(combinedGroups);
            }
          }
        } catch (uiErr) {
          request.log.warn({ err: uiErr }, 'OIDC userinfo fetch failed, continuing with id_token claims');
        }
      }

      const db = getDb();
      const issuer = normalizeIssuer(discovery.issuer);
      const subject = idClaims.sub;
      const email = typeof mergedClaims.email === 'string' ? mergedClaims.email : null;
      const preferredUsername = typeof mergedClaims.preferred_username === 'string'
        ? mergedClaims.preferred_username
        : (typeof mergedClaims.nickname === 'string' ? mergedClaims.nickname : null);
      const pictureUrl = typeof mergedClaims.picture === 'string' ? mergedClaims.picture : undefined;
      const now = Date.now();

      // Mode 1: Admin-generated link flow for an existing account
      if (pending.linkUserId) {
        const targetUser = db.select().from(schema.users).where(eq(schema.users.id, pending.linkUserId)).get();
        if (!targetUser || targetUser.isDeleted === 1) {
          return reply.redirect('/login?oidc_error=user_not_found');
        }

        const existingBySub = db.select()
          .from(schema.userOidcLinks)
          .where(and(eq(schema.userOidcLinks.issuer, issuer), eq(schema.userOidcLinks.subject, subject)))
          .get();

        if (existingBySub && existingBySub.userId !== targetUser.id) {
          return reply.redirect('/login?oidc_error=subject_already_linked');
        }

        // Remove any previous link for this user on the same issuer before upserting
        db.delete(schema.userOidcLinks)
          .where(and(eq(schema.userOidcLinks.userId, targetUser.id), eq(schema.userOidcLinks.issuer, issuer)))
          .run();

        const avatarSync = await syncOidcAvatar({
          userId: targetUser.id,
          pictureUrl,
          currentAvatar: targetUser.avatar,
          lastSourceUrl: null,
          issuerUrl: discovery.issuer,
          accessToken: tokenData.access_token,
          userSyncEnabled: targetUser.oidcAvatarSyncEnabled !== 0,
        });

        if (avatarSync.updated) {
          db.update(schema.users)
            .set({ avatar: avatarSync.avatar, profileUpdatedAt: now })
            .where(eq(schema.users.id, targetUser.id))
            .run();
          const refreshed = db.select().from(schema.users).where(eq(schema.users.id, targetUser.id)).get();
          if (refreshed) {
            connectionManager.sendToUser(targetUser.id, { type: 'user_updated', user: sanitizeUser(refreshed) });
          }
        }

        db.insert(schema.userOidcLinks).values({
          id: generateSnowflake(),
          userId: targetUser.id,
          issuer,
          subject,
          email,
          preferredUsername,
          lastAvatarSourceUrl: avatarSync.lastAvatarSourceUrl,
          linkedAt: now,
          lastLoginAt: now,
        }).run();

        syncAdminRoleFromOidc(targetUser.id, mergedClaims);

        const ticket = createOidcLoginTicket(targetUser.id);
        return reply.redirect(`/auth/callback?oidc_ticket=${encodeURIComponent(ticket)}&oidc_linked=1`);
      }

      // Mode 2: Normal OIDC login
      const link = db.select()
        .from(schema.userOidcLinks)
        .where(and(eq(schema.userOidcLinks.issuer, issuer), eq(schema.userOidcLinks.subject, subject)))
        .get();

      let user = link
        ? db.select().from(schema.users).where(eq(schema.users.id, link.userId)).get()
        : undefined;

      if (user) {
        if (user.isDeleted === 1) {
          return reply.redirect('/login?oidc_error=account_deleted');
        }

        if (isUserSourceOfActiveIpBan(user.id)) {
          autoBanEvadingAccount(request.ip, user.id);
          return reply.redirect('/login?oidc_error=account_banned');
        }

        const avatarSync = await syncOidcAvatar({
          userId: user.id,
          pictureUrl,
          currentAvatar: user.avatar,
          lastSourceUrl: link?.lastAvatarSourceUrl ?? null,
          issuerUrl: discovery.issuer,
          accessToken: tokenData.access_token,
          userSyncEnabled: user.oidcAvatarSyncEnabled !== 0,
        });

        if (avatarSync.updated) {
          db.update(schema.users)
            .set({ avatar: avatarSync.avatar, profileUpdatedAt: now })
            .where(eq(schema.users.id, user.id))
            .run();
          const refreshed = db.select().from(schema.users).where(eq(schema.users.id, user.id)).get();
          if (refreshed) {
            connectionManager.sendToUser(user.id, { type: 'user_updated', user: sanitizeUser(refreshed) });
          }
        }

        db.update(schema.userOidcLinks)
          .set({
            email,
            preferredUsername,
            lastAvatarSourceUrl: avatarSync.lastAvatarSourceUrl,
            lastLoginAt: now,
          })
          .where(eq(schema.userOidcLinks.id, link!.id))
          .run();

        syncAdminRoleFromOidc(user.id, mergedClaims);
      } else {
        if (!config.oidc.autoRegister) {
          if (pending.handoffId) failOidcHandoff(pending.handoffId, 'not_linked');
          return reply.redirect('/login?oidc_error=not_linked');
        }

        const candidateName =
          preferredUsername
          ?? (email ? email.split('@')[0] : undefined)
          ?? (typeof mergedClaims.name === 'string' ? mergedClaims.name : undefined)
          ?? `user_${subject.slice(0, 8)}`;

        const username = pickUniqueUsername(candidateName);
        const displayName = (typeof mergedClaims.name === 'string' && mergedClaims.name.trim())
          ? mergedClaims.name.trim().slice(0, 64)
          : (preferredUsername ?? username);

        const userCount = db.select({ count: sql<number>`count(*)` }).from(schema.users).get()?.count ?? 0;
        const userGroups = extractOidcGroups(mergedClaims, config.oidc.groupsClaim);
        const isAdminByGroup = matchesAdminGroups(userGroups, config.oidc.adminGroups);
        const isAdmin = (userCount === 0 || isAdminByGroup) ? 1 : 0;

        const userId = generateSnowflake();
        const avatarColor = AVATAR_COLORS[Math.floor(Math.random() * AVATAR_COLORS.length)] ?? '#7c3aed';

        const avatarSync = await syncOidcAvatar({
          userId,
          pictureUrl,
          currentAvatar: null,
          lastSourceUrl: null,
          issuerUrl: discovery.issuer,
          accessToken: tokenData.access_token,
        });

        db.insert(schema.users).values({
          id: userId,
          username,
          displayName,
          passwordHash: '!oidc-managed',
          avatar: avatarSync.avatar,
          avatarColor,
          isAdmin,
          status: 'offline',
          chosenStatus: 'online',
          createdAt: now,
        }).run();

        db.insert(schema.userOidcLinks).values({
          id: generateSnowflake(),
          userId,
          issuer,
          subject,
          email,
          preferredUsername,
          lastAvatarSourceUrl: avatarSync.lastAvatarSourceUrl,
          linkedAt: now,
          lastLoginAt: now,
        }).run();

        user = db.select().from(schema.users).where(eq(schema.users.id, userId)).get();
        if (!user) {
          return reply.redirect('/login?oidc_error=user_create_failed');
        }
      }

      if (pending.handoffId) {
        // Security (CRIT-3): NEVER auto-complete an OIDC handoff on the GET callback,
        // and NEVER set cookies (preserving the server's zero-cookie CORS invariant).
        // Require the user to enter the RFC 8628 verification code displayed in the app.
        const confirmation = createOidcHandoffConfirmation({
          handoffId: pending.handoffId,
          userId: user.id,
          username: user.username,
          redirect: pending.redirect,
        });
        if (!confirmation) {
          return reply.redirect('/login?oidc_error=invalid_state');
        }
        const isPt = /\bpt\b/i.test(String(request.headers['accept-language'] ?? ''));
        return reply
          .code(200)
          .header('Content-Type', 'text/html; charset=utf-8')
          .header('Cache-Control', 'no-store')
          .send(renderHandoffConfirmHtml({
            isPt,
            username: user.username,
            confirmToken: confirmation.confirmToken,
          }));
      }

      const ticket = createOidcLoginTicket(user.id);
      if (pending.client === 'desktop' || pending.client === 'mobile') {
        const deepLink = `balacopapo://auth/callback?oidc_ticket=${encodeURIComponent(ticket)}`;
        const webFallback = `/auth/callback?oidc_ticket=${encodeURIComponent(ticket)}`;
        const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <meta http-equiv="refresh" content="0;url=${deepLink}" />
  <title>Balacopapo</title>
  <style>
    body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#0f1117;color:#e5e7eb;font-family:system-ui,-apple-system,sans-serif;padding:24px}
    .card{max-width:420px;width:100%;background:#181b24;border:1px solid rgba(255,255,255,.08);border-radius:12px;padding:28px;text-align:center}
    h1{margin:0 0 8px;font-size:20px}
    p{margin:0 0 20px;font-size:14px;color:#9ca3af;line-height:1.5}
    .btn{display:inline-block;width:100%;box-sizing:border-box;padding:12px 16px;border-radius:8px;background:#7c3aed;color:#fff;text-decoration:none;font-weight:600;font-size:14px}
    .sub{display:inline-block;margin-top:14px;font-size:12px;color:#9ca3af;text-decoration:underline}
  </style>
</head>
<body>
  <div class="card">
    <h1>Balacopapo</h1>
    <p>Authentication complete. Click below if the app does not open automatically.</p>
    <a class="btn" href="${deepLink}">Open Balacopapo</a>
    <a class="sub" href="${webFallback}">Continue in browser instead</a>
  </div>
</body>
</html>`;
        return reply
          .code(200)
          .header('Content-Type', 'text/html; charset=utf-8')
          .header('Cache-Control', 'no-store')
          .send(html);
      }

      const params = new URLSearchParams();
      params.set('oidc_ticket', ticket);
      if (pending.redirect && pending.redirect !== '/channels/@me') {
        params.set('redirect', pending.redirect);
      }
      return reply.redirect(`/auth/callback?${params.toString()}`);
    } catch (err) {
      request.log.error({ err }, 'OIDC callback failed');
      if (pending.handoffId) {
        failOidcHandoff(pending.handoffId, 'callback_failed');
      }
      return reply.redirect('/login?oidc_error=callback_failed');
    }
  });

  app.post<{ Body: { ticket?: string } }>('/api/auth/oidc/exchange', {
    config: {
      rateLimit: {
        max: 30,
        timeWindow: '5 minutes',
        keyGenerator: (request: FastifyRequest) => request.ip,
      },
    },
  }, async (request, reply) => {
    const ticket = request.body?.ticket;
    if (!ticket || typeof ticket !== 'string') {
      return reply.code(400).send({ error: 'oidc_ticket_required' });
    }

    const userId = consumeOidcLoginTicket(ticket);
    if (!userId) {
      return reply.code(401).send({ error: 'oidc_ticket_invalid' });
    }

    const db = getDb();
    const user = db.select().from(schema.users).where(eq(schema.users.id, userId)).get();
    if (!user || user.isDeleted === 1) {
      return sendError(reply, 404, 'user_not_found');
    }

    const token = signJwt({ userId: user.id, username: user.username });
    const response: AuthResponse = {
      token,
      user: sanitizeUser(user, true),
    };
    return reply.code(200).send(response);
  });

  // ─── Admin OIDC Management (Instance Settings) ───────────────────────────

  app.get('/api/admin/oidc/config', {
    preHandler: [authenticate, requireAdmin],
  }, async (request, reply) => {
    const response: AdminOidcConfigResponse = {
      enabled: config.oidc.enabled,
      configured: isOidcConfigured(),
      issuerUrl: config.oidc.issuerUrl ?? null,
      clientId: config.oidc.clientId ?? null,
      hasClientSecret: Boolean(config.oidc.clientSecret),
      displayName: config.oidc.displayName,
      scopes: config.oidc.scopes,
      autoRegister: config.oidc.autoRegister,
      syncAvatar: config.oidc.syncAvatar,
      groupsClaim: config.oidc.groupsClaim,
      adminGroups: [...config.oidc.adminGroups],
      passwordLoginDisabled: config.oidc.disablePasswordLogin && isOidcConfigured(),
      callbackUrl: resolveOidcRedirectUri(inferRequestOrigin(request)),
    };
    return reply.code(200).send(response);
  });

  app.get<{ Querystring: { q?: string } }>('/api/admin/oidc/users', {
    preHandler: [authenticate, requireAdmin],
  }, async (request, reply) => {
    const db = getDb();
    const q = request.query.q?.trim().toLowerCase() ?? '';

    const users = db.select()
      .from(schema.users)
      .where(and(eq(schema.users.isDeleted, 0), isNull(schema.users.homeInstance)))
      .orderBy(desc(schema.users.createdAt))
      .all();

    const links = db.select().from(schema.userOidcLinks).all();
    const currentIssuer = config.oidc.issuerUrl ? normalizeIssuer(config.oidc.issuerUrl) : null;

    const linkByUserId = new Map<string, typeof schema.userOidcLinks.$inferSelect>();
    for (const link of links) {
      const existing = linkByUserId.get(link.userId);
      // Prefer link matching the currently configured issuer if a user has multiple
      if (!existing || (currentIssuer && normalizeIssuer(link.issuer) === currentIssuer)) {
        linkByUserId.set(link.userId, link);
      }
    }

    const mapped = users
      .map((u) => {
        const l = linkByUserId.get(u.id);
        return {
          id: u.id,
          username: u.username,
          displayName: u.displayName,
          avatar: u.avatar,
          avatarColor: u.avatarColor,
          isAdmin: u.isAdmin === 1,
          createdAt: u.createdAt,
          oidcLink: l
            ? {
                issuer: l.issuer,
                subject: l.subject,
                email: l.email,
                preferredUsername: l.preferredUsername,
                linkedAt: l.linkedAt,
                lastLoginAt: l.lastLoginAt,
              }
            : null,
        };
      })
      .filter((u) => {
        if (!q) return true;
        return (
          u.username.toLowerCase().includes(q)
          || (u.displayName?.toLowerCase().includes(q) ?? false)
          || (u.oidcLink?.subject.toLowerCase().includes(q) ?? false)
          || (u.oidcLink?.email?.toLowerCase().includes(q) ?? false)
        );
      });

    const response: AdminOidcUsersResponse = { users: mapped };
    return reply.code(200).send(response);
  });

  app.post<{ Body: AdminOidcLinkRequest }>('/api/admin/oidc/links', {
    preHandler: [authenticate, requireAdmin],
  }, async (request, reply) => {
    if (!config.oidc.issuerUrl) {
      return reply.code(400).send({ error: 'oidc_issuer_not_configured' });
    }

    const { userId, subject, email, preferredUsername } = request.body ?? {};
    if (!userId || typeof userId !== 'string' || !subject || typeof subject !== 'string' || !subject.trim()) {
      return reply.code(400).send({ error: 'oidc_link_fields_required' });
    }

    const db = getDb();
    const user = db.select().from(schema.users).where(eq(schema.users.id, userId)).get();
    if (!user || user.isDeleted === 1) {
      return sendError(reply, 404, 'user_not_found');
    }
    if (user.homeInstance) {
      return reply.code(400).send({ error: 'federated_user_cannot_link_oidc' });
    }

    const issuer = normalizeIssuer(config.oidc.issuerUrl);
    const trimmedSub = subject.trim();

    const conflict = db.select()
      .from(schema.userOidcLinks)
      .where(and(eq(schema.userOidcLinks.issuer, issuer), eq(schema.userOidcLinks.subject, trimmedSub)))
      .get();

    if (conflict && conflict.userId !== userId) {
      return reply.code(409).send({ error: 'oidc_subject_already_linked' });
    }

    db.delete(schema.userOidcLinks)
      .where(and(eq(schema.userOidcLinks.userId, userId), eq(schema.userOidcLinks.issuer, issuer)))
      .run();

    const now = Date.now();
    db.insert(schema.userOidcLinks).values({
      id: generateSnowflake(),
      userId,
      issuer,
      subject: trimmedSub,
      email: email?.trim() || null,
      preferredUsername: preferredUsername?.trim() || null,
      lastAvatarSourceUrl: null,
      linkedAt: now,
      lastLoginAt: null,
    }).run();

    return reply.code(200).send({
      success: true,
      link: {
        issuer,
        subject: trimmedSub,
        email: email?.trim() || null,
        preferredUsername: preferredUsername?.trim() || null,
        linkedAt: now,
        lastLoginAt: null,
      },
    });
  });

  app.post<{ Body: { userId?: string } }>('/api/admin/oidc/link-token', {
    preHandler: [authenticate, requireAdmin],
  }, async (request, reply) => {
    if (!isOidcConfigured()) {
      return reply.code(400).send({ error: 'oidc_not_configured' });
    }

    const userId = request.body?.userId;
    if (!userId || typeof userId !== 'string') {
      return reply.code(400).send({ error: 'user_id_required' });
    }

    const db = getDb();
    const user = db.select().from(schema.users).where(eq(schema.users.id, userId)).get();
    if (!user || user.isDeleted === 1 || user.homeInstance) {
      return sendError(reply, 404, 'user_not_found');
    }

    const { token, expiresAt } = createAdminOidcLinkToken(userId);
    const origin = resolvePublicBaseOrigin(inferRequestOrigin(request));
    const response: AdminOidcLinkTokenResponse = {
      linkUrl: `${origin}/api/auth/oidc/start?linkToken=${encodeURIComponent(token)}`,
      expiresAt,
    };
    return reply.code(200).send(response);
  });

  app.delete<{ Params: { userId: string } }>('/api/admin/oidc/links/:userId', {
    preHandler: [authenticate, requireAdmin],
  }, async (request, reply) => {
    const { userId } = request.params;
    const db = getDb();
    db.delete(schema.userOidcLinks).where(eq(schema.userOidcLinks.userId, userId)).run();
    return reply.code(200).send({ success: true });
  });

  // ─── User OIDC Avatar Sync (Profile Settings) ────────────────────────────

  function findPrimaryUserOidcLink(userId: string): typeof schema.userOidcLinks.$inferSelect | undefined {
    const db = getDb();
    const links = db.select()
      .from(schema.userOidcLinks)
      .where(eq(schema.userOidcLinks.userId, userId))
      .all();
    if (links.length === 0) return undefined;
    const currentIssuer = config.oidc.issuerUrl ? normalizeIssuer(config.oidc.issuerUrl) : null;
    if (currentIssuer) {
      const exact = links.find((l) => normalizeIssuer(l.issuer) === currentIssuer);
      if (exact) return exact;
    }
    return links[0];
  }

  app.get('/api/users/@me/oidc', {
    preHandler: [authenticate],
  }, async (request, reply) => {
    const db = getDb();
    const user = db.select().from(schema.users).where(eq(schema.users.id, request.userId)).get();
    if (!user || user.isDeleted === 1) {
      return sendError(reply, 401, 'account_deleted');
    }

    const link = findPrimaryUserOidcLink(user.id);
    const hasAvatarSource = Boolean(
      link?.lastAvatarSourceUrl
      && link.lastAvatarSourceUrl.trim().length > 0
      && link.lastAvatarSourceUrl !== 'data:image/inline',
    );

    const response: UserOidcStatusResponse = {
      oidcEnabled: isOidcConfigured(),
      providerName: config.oidc.displayName,
      serverSyncEnabled: config.oidc.syncAvatar,
      linked: Boolean(link),
      hasAvatarSource,
      syncAvatarEnabled: user.oidcAvatarSyncEnabled !== 0,
    };
    return reply.code(200).send(response);
  });

  app.post('/api/users/@me/oidc/sync-avatar', {
    preHandler: [authenticate],
    config: {
      rateLimit: {
        max: 10,
        timeWindow: '1 minute',
        keyGenerator: (request: FastifyRequest) => request.userId ?? request.ip,
      },
    },
  }, async (request, reply) => {
    const db = getDb();
    const user = db.select().from(schema.users).where(eq(schema.users.id, request.userId)).get();
    if (!user || user.isDeleted === 1) {
      return sendError(reply, 401, 'account_deleted');
    }

    if (user.homeInstance && user.federationHomeOrphaned !== 1) {
      return sendError(reply, 403, 'profile_managed_by_home');
    }

    const link = findPrimaryUserOidcLink(user.id);
    if (!link) {
      return reply.code(404).send({ error: 'oidc_not_linked' });
    }

    if (!link.lastAvatarSourceUrl || link.lastAvatarSourceUrl === 'data:image/inline') {
      const response: SyncOidcAvatarResponse = {
        synced: false,
        updated: false,
        reason: 'no_source',
      };
      return reply.code(200).send(response);
    }

    const avatarSync = await syncOidcAvatar({
      userId: user.id,
      pictureUrl: link.lastAvatarSourceUrl,
      currentAvatar: user.avatar,
      lastSourceUrl: link.lastAvatarSourceUrl,
      issuerUrl: link.issuer,
      manual: true,
    });

    if (avatarSync.updated) {
      const now = Date.now();
      db.update(schema.users)
        .set({ avatar: avatarSync.avatar, profileUpdatedAt: now })
        .where(eq(schema.users.id, user.id))
        .run();

      const refreshed = db.select().from(schema.users).where(eq(schema.users.id, user.id)).get();
      if (refreshed) {
        const selfUser = sanitizeUser(refreshed, true);
        const publicUser = sanitizeUser(refreshed, false);
        connectionManager.sendToUser(user.id, { type: 'user_updated', user: selfUser });
        for (const targetId of collectProfileBroadcastTargetIds(user.id)) {
          if (targetId !== user.id) {
            connectionManager.sendToUser(targetId, { type: 'user_updated', user: publicUser });
          }
        }
        const response: SyncOidcAvatarResponse = {
          synced: true,
          updated: true,
          user: selfUser,
        };
        return reply.code(200).send(response);
      }
    }

    if (avatarSync.reason === 'unchanged') {
      const response: SyncOidcAvatarResponse = {
        synced: true,
        updated: false,
        reason: 'unchanged',
        user: sanitizeUser(user, true),
      };
      return reply.code(200).send(response);
    }

    const response: SyncOidcAvatarResponse = {
      synced: false,
      updated: false,
      reason: avatarSync.reason === 'auth_required' || avatarSync.reason === 'no_source'
        ? avatarSync.reason
        : 'fetch_failed',
    };
    return reply.code(200).send(response);
  });
}
