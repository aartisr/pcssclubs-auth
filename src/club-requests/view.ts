import type { Context } from 'hono';
import type { ClientRequest, User } from '../storage/store.js';
import { labStyles } from '../lab/styles.js';

const escapeHtml = (value: string) => value.replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]!);

function page(c: Context, title: string, content: string, status: 200 | 400 | 401 | 403 | 404 | 409 | 429 | 503 = 200) {
  c.header('Cache-Control', 'no-store');
  c.header('Pragma', 'no-cache');
  c.header('Referrer-Policy', 'same-origin');
  c.header('X-Content-Type-Options', 'nosniff');
  c.header('X-Frame-Options', 'DENY');
  c.header('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'");
  return c.html(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(title)} · PCSS Clubs Auth</title><style>${labStyles}</style></head>
    <body><div class="shell"><header class="topbar"><div class="brand"><span class="mark" aria-hidden="true">✳</span>PCSS Clubs / Auth</div><a href="/lab">Club Login Lab</a></header><main><section class="hero"><p class="eyebrow">Club website credentials</p><h1>${escapeHtml(title)}</h1><p>School sign-in connects each approved club website to the shared login service.</p></section>${content}</main></div></body></html>`, status);
}

export function unavailablePage(c: Context) {
  return page(c, 'Club credentials are not available yet', '<section class="panel"><h2>Setup is still in progress</h2><p class="lead">The site team needs to finish school-account and reviewer setup before clubs can request login credentials.</p><a href="https://pcssclubs.org/support">Return to Pioneer Clubs Support →</a></section>', 503);
}

function issuedSecret(secret: string, clientId: string) {
  return `<section class="panel issued-secret" role="status"><h2>Copy your new secret now</h2><p>This value appears only in this response. Store it as your website's server-side OIDC_CLIENT_SECRET. Do not put it in Git, browser code, or chat.</p>
    <div class="field"><label for="issued-client-id">Client ID</label><input id="issued-client-id" readonly value="${escapeHtml(clientId)}"></div>
    <div class="field"><label for="issued-secret">Client secret</label><input id="issued-secret" readonly value="${escapeHtml(secret)}" autocomplete="off"></div>
    <p class="fine-print">If you lose the secret, return here and rotate it. The previous secret remains valid for one hour after rotation.</p></section>`;
}

function ownerRequestRow(request: ClientRequest) {
  const status = request.status === 'pending' ? 'Awaiting administrator review'
    : request.status === 'approved' ? 'Approved — ready to claim'
      : request.status === 'denied' ? 'Not approved' : 'Client created';
  return `<section class="panel" style="margin-top:16px"><div class="panel-heading"><div><h2>${escapeHtml(request.clubName)}</h2><p class="fine-print">${escapeHtml(request.campus)} · ${escapeHtml(status)}</p></div><span class="tiny-badge">${escapeHtml(request.clientId)}</span></div>
    <p class="fine-print">Callback: ${escapeHtml(request.redirectUri)}<br>Post logout: ${escapeHtml(request.logoutUri)}</p>
    ${request.status === 'approved' ? `<form action="/clubs/credentials/claim" method="post"><input type="hidden" name="request_id" value="${escapeHtml(request.id)}"><button class="primary" type="submit">Create my client and show secret <span aria-hidden="true">→</span></button></form>` : ''}
    ${request.status === 'claimed' ? `<form action="/clubs/credentials/rotate" method="post" autocomplete="off"><input type="hidden" name="client_id" value="${escapeHtml(request.clientId)}"><label for="confirm-${escapeHtml(request.id)}">Type your client ID to rotate a lost secret</label><input id="confirm-${escapeHtml(request.id)}" name="confirm_client_id" required maxlength="64"><button class="secondary" type="submit">Rotate and show new secret <span aria-hidden="true">→</span></button></form>` : ''}
  </section>`;
}

export function ownerPage(c: Context, user: User | null, requests: ClientRequest[], message = '', secret?: string, issuedClientId?: string, status: 200 | 400 | 401 | 403 | 409 | 429 | 503 = 200) {
  const notice = message ? `<div class="notice ${secret ? 'notice-success' : 'notice-warn'}" role="status"><p>${escapeHtml(message)}</p></div>` : '';
  if (!user) return page(c, 'Connect your club website', `${notice}<section class="panel"><h2>Sign in with your school account</h2><p class="lead">Start a fresh school sign-in through the Pioneer Clubs portal, then return to this page from Support to request credentials.</p><a href="https://pcssclubs.org/api/auth/start?chooseAccount=1&amp;returnTo=%2Fsupport">Open Pioneer Clubs sign-in →</a></section>`, status);
  const content = `${notice}${secret && issuedClientId ? issuedSecret(secret, issuedClientId) : ''}
    <section class="panel"><h2>Request a login client</h2><p class="lead">Signed in as ${escapeHtml(user.email ?? '')}. Give the exact site addresses. A school administrator will verify your club and control of the site before you can create credentials. Your request details are saved for review and status tracking.</p>
      <form action="/clubs/credentials/request" method="post" autocomplete="off">
        <div class="field"><label for="club-name">Club or team name</label><input id="club-name" name="club_name" required maxlength="100"></div>
        <div class="field"><label for="campus">Campus</label><select id="campus" name="campus" required><option value="">Choose campus</option><option value="pcss1">PCSS I</option><option value="pcss2">PCSS II</option></select></div>
        <div class="field"><label for="advisor-email">Advisor school email</label><input id="advisor-email" name="advisor_email" type="email" required maxlength="254" placeholder="advisor@pioneercss.org"></div>
        <div class="field"><label for="redirect-uri">Exact sign-in callback URL</label><input id="redirect-uri" name="redirect_uri" type="url" required maxlength="512" placeholder="https://yourclub.pcssclubs.org/api/auth/callback"></div>
        <div class="field"><label for="logout-uri">Exact post logout URL</label><input id="logout-uri" name="logout_uri" type="url" required maxlength="512" placeholder="https://yourclub.pcssclubs.org/"></div>
        <button class="primary" type="submit">Send for review <span aria-hidden="true">→</span></button>
      </form></section>
    <section aria-labelledby="requests-title" style="margin-top:28px"><h2 id="requests-title">Your requests</h2>${requests.length ? requests.map(ownerRequestRow).join('') : '<p class="lead">No requests yet.</p>'}</section>`;
  return page(c, 'Connect your club website', content, status);
}

export function adminPage(c: Context, requests: Array<{ request: ClientRequest; ownerEmail: string }>, message = '', status: 200 | 400 | 401 | 403 | 409 | 429 | 503 = 200) {
  const rows = requests.map(({ request, ownerEmail }) => `<section class="panel" style="margin-top:16px"><h2>${escapeHtml(request.clubName)}</h2>
    <p class="fine-print">Request ${escapeHtml(request.id)} · ${escapeHtml(request.campus)}<br>Requester: ${escapeHtml(ownerEmail)}<br>Advisor supplied: ${escapeHtml(request.advisorEmail)}<br>Callback: ${escapeHtml(request.redirectUri)}<br>Post logout: ${escapeHtml(request.logoutUri)}</p>
    <form action="/lab/requests" method="post" autocomplete="off"><input type="hidden" name="request_id" value="${escapeHtml(request.id)}">
      <div class="field"><label for="confirm-${escapeHtml(request.id)}">Type request ID to confirm your decision</label><input id="confirm-${escapeHtml(request.id)}" name="confirm_request_id" required></div>
      <div class="field"><label for="admin-${escapeHtml(request.id)}">Administrator key</label><input id="admin-${escapeHtml(request.id)}" name="admin_key" type="password" required autocomplete="off"></div>
      <div class="field"><label><input type="checkbox" name="verified" value="yes"> I verified club approval and control of this hostname</label></div>
      <button class="primary" name="action" value="approve" type="submit">Approve this request</button>
      <button class="secondary" name="action" value="deny" type="submit">Deny this request</button>
    </form></section>`).join('');
  return page(c, 'Review client requests', `${message ? `<div class="notice notice-warn" role="status"><p>${escapeHtml(message)}</p></div>` : ''}
    <section class="panel"><p class="lead">A verified school account and the separate administrator key are required for every review. Check the advisor and club approval through the school's process, and verify control of the requested hostname before approving.</p>
      <form action="/lab/requests" method="post" autocomplete="off"><label for="admin-key">Administrator key</label><input id="admin-key" name="admin_key" type="password" required autocomplete="off"><button class="secondary" name="action" value="list" type="submit">Load pending requests</button></form></section>
    ${requests.length ? `<section style="margin-top:28px"><h2>Pending requests</h2>${rows}</section>` : ''}`, status);
}
