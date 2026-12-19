import type { Context } from 'hono';
import type { AuthConfig } from '../config.js';
import type { Store } from '../storage/store.js';
import { labReady, type LabCheck, type LabView } from './domain.js';
import { labAuthorized } from './security.js';
import { labStyles } from './styles.js';
import { schoolUser } from '../club-requests/identity.js';

function escapeHtml(value: string) {
  const entities: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  return value.replace(/[&<>"']/g, character => entities[character]!);
}

function notice(view: LabView) {
  if (!view.message) return '';
  return `<div class="notice ${view.success ? 'notice-success' : 'notice-warn'}" role="status">
    <span aria-hidden="true">${view.success ? '✦' : '!'}</span><p>${escapeHtml(view.message)}</p>
  </div>`;
}

function checkRow(check: LabCheck) {
  return `<li class="result-row">
    <span class="result-icon ${check.ok ? 'pass' : 'fail'}" aria-hidden="true">${check.ok ? '✓' : '!'}</span>
    <div><strong>${escapeHtml(check.label)}</strong><p>${escapeHtml(check.detail)}</p></div>
    <span class="result-state ${check.ok ? 'good' : 'attention'}">${check.ok ? 'Passed' : 'Check'}</span>
  </li>`;
}

function results(view: LabView) {
  if (!view.checks) return '';
  const passed = view.checks.filter(check => check.ok).length;
  return `<section class="result-panel" aria-labelledby="results-title">
    <div class="panel-heading"><div><p class="eyebrow">Your report</p><h2 id="results-title">Registration check</h2></div>
      <span class="pill ${passed === view.checks.length ? 'pill-good' : 'pill-warn'}">${passed} of ${view.checks.length} passed</span></div>
    <ul class="result-list">${view.checks.map(checkRow).join('')}</ul>
    <p class="fine-print">This checks the broker's current registration. It does not modify a client or store the submitted secret.</p>
  </section>`;
}

function gate() {
  return `<section class="panel gate" aria-labelledby="gate-title">
    <div class="icon-tile">✳</div><p class="eyebrow">Operator access</p>
    <h2 id="gate-title">Unlock the lab</h2>
    <p>Enter the lab access key configured for this broker environment. This key stays on the server and is never added to a URL.</p>
    <form action="/lab/unlock" method="post">
      <label for="access-key">Access key</label>
      <input id="access-key" name="access_key" type="password" required autocomplete="off" minlength="32" placeholder="Enter your lab access key">
      <button class="primary" type="submit">Open readiness studio <span aria-hidden="true">↗</span></button>
    </form>
  </section>`;
}

function checkPanel(view: LabView) {
  return `<section class="panel" aria-labelledby="check-title">
    <div class="panel-heading"><div><p class="eyebrow">01 / Inspect</p><h2 id="check-title">Check a club's credentials</h2></div><span class="tiny-badge">Server verified</span></div>
    <p class="lead">Compare the values a club plans to use against its registration on this broker. Nothing is changed.</p>
    <form action="/lab/check" method="post" autocomplete="off">
      <div class="field"><label for="client-id">Client ID</label>
        <input id="client-id" name="client_id" required maxlength="64" placeholder="robotics" value="${escapeHtml(view.clubId ?? '')}">
        <small>The ID given to this club by the broker.</small></div>
      <div class="field"><label for="client-secret">Client secret</label>
        <input id="client-secret" name="client_secret" type="password" required maxlength="512" placeholder="Paste the club's client secret" autocomplete="new-password">
        <small>Submitted over this origin to the broker. Never shown again or saved by this page.</small></div>
      <div class="field"><label for="redirect-uri">Callback URL</label>
        <input id="redirect-uri" name="redirect_uri" type="url" required maxlength="512" placeholder="https://club.example.org/api/auth/callback">
        <small>Exact match required, including scheme, port, path, and trailing slash.</small></div>
      <div class="field"><label for="logout-uri">Post logout URL <span class="optional">optional</span></label>
        <input id="logout-uri" name="logout_uri" type="url" maxlength="512" placeholder="https://club.example.org/"></div>
      <button class="primary" type="submit">Run registration check <span aria-hidden="true">→</span></button>
    </form>
  </section>`;
}

function simulationPanel(config: AuthConfig, ready: boolean) {
  const hint = config.NODE_ENV === 'production'
    ? 'Provision auth-lab with this broker callback and set AUTH_LAB_CLIENT_SECRET.'
    : 'The local memory fixture should be ready; check the broker configuration.';
  return `<section class="panel simulation" aria-labelledby="simulation-title">
    <div class="panel-heading"><div><p class="eyebrow">02 / Experience</p><h2 id="simulation-title">Walk through a club login</h2></div>
      <span class="tiny-badge ${ready ? 'ready' : ''}">${ready ? 'Ready to run' : 'Setup needed'}</span></div>
    <p class="lead">Be the club for a moment. This lab acts as a registered club app, sends you to Google through the broker, exchanges a one-time code, and verifies the returned ID token.</p>
    <ol class="steps">
      <li><span>1</span><div><strong>Club requests sign-in</strong><p>State, nonce, and PKCE are created for this browser.</p></div></li>
      <li><span>2</span><div><strong>Google verifies your identity</strong><p>The broker handles the school sign-in and callback.</p></div></li>
      <li><span>3</span><div><strong>Club receives proof</strong><p>The lab checks the code and signed token, then shows a report.</p></div></li>
    </ol>
    <form action="/lab/start" method="post"><button class="secondary" type="submit" ${ready ? '' : 'disabled'}>Start simulated club login <span aria-hidden="true">↗</span></button></form>
    <p class="fine-print">${ready ? 'Uses a dedicated lab client. Your club credentials are never used in this simulation.' : hint}</p>
  </section>`;
}

function clientAdminPanel(view: LabView, schoolSignedIn: boolean) {
  if (!schoolSignedIn) return `<section class="panel client-admin" aria-labelledby="client-admin-title">
    <div class="panel-heading"><div><p class="eyebrow">Administrator only</p><h2 id="client-admin-title">Issue a client secret</h2></div></div>
    <p class="lead">First, use <a href="#simulation-title">Start simulated club login</a> above with your school account. The client tools appear here when you return.</p>
  </section>`;
  const issued = view.issuedSecret && view.clubId
    ? `<div class="issued-secret" role="status"><h3>${view.issuedAction === 'rotated' ? 'New secret after rotation' : 'New client secret'}</h3>
        <p>Client ID: <strong>${escapeHtml(view.clubId)}</strong>. Copy this secret into that application's server-side environment now. It cannot be displayed again.</p>
        <label for="issued-secret">Client secret</label><input id="issued-secret" readonly value="${escapeHtml(view.issuedSecret)}" autocomplete="off"></div>`
    : '';
  return `<section class="panel client-admin" aria-labelledby="client-admin-title">
    <div class="panel-heading"><div><p class="eyebrow">Administrator only</p><h2 id="client-admin-title">Issue a client secret</h2></div><span class="tiny-badge">One-time display</span></div>
    <p class="lead">Create a new client or rotate an existing secret. The administrator key is separate from the Lab access key. Stored secrets cannot be viewed.</p>
    <p class="fine-print"><a href="/lab/requests">Review club-owner credential requests →</a></p>
    ${issued}
    <div class="admin-forms"><form action="/lab/clients" method="post" autocomplete="off">
      <h3>Create a client</h3>
      <div class="field"><label for="new-client-id">Client ID</label><input id="new-client-id" name="client_id" required maxlength="64" value="portal-prod"></div>
      <div class="field"><label for="new-display-name">Display name</label><input id="new-display-name" name="display_name" required maxlength="120" value="Pioneer Clubs portal"></div>
      <div class="field"><label for="new-redirect-uri">Callback URL</label><input id="new-redirect-uri" name="redirect_uri" type="url" required maxlength="512" value="https://pcssclubs.org/api/auth/callback"></div>
      <div class="field"><label for="new-logout-uri">Post logout URL</label><input id="new-logout-uri" name="logout_uri" type="url" maxlength="512" value="https://pcssclubs.org/"></div>
      <div class="field"><label for="create-admin-key">Administrator key</label><input id="create-admin-key" name="admin_key" type="password" required autocomplete="off"></div>
      <button class="primary" name="action" value="create" type="submit">Create client and show secret <span aria-hidden="true">→</span></button>
    </form><form action="/lab/clients" method="post" autocomplete="off">
      <h3>Rotate a lost secret</h3><p class="fine-print">The old secret remains valid for one hour. Update the application's server-side setting and redeploy within that time.</p>
      <div class="field"><label for="rotate-client-id">Existing client ID</label><input id="rotate-client-id" name="client_id" required maxlength="64" placeholder="portal-prod"></div>
      <div class="field"><label for="confirm-client-id">Type the client ID again to confirm</label><input id="confirm-client-id" name="confirm_client_id" required maxlength="64"></div>
      <div class="field"><label for="rotate-admin-key">Administrator key</label><input id="rotate-admin-key" name="admin_key" type="password" required autocomplete="off"></div>
      <button class="secondary" name="action" value="rotate" type="submit">Rotate and show new secret <span aria-hidden="true">→</span></button>
    </form></div>
  </section>`;
}

function document(config: AuthConfig, view: LabView, locked: boolean, ready: boolean, schoolSignedIn: boolean) {
  const issuer = escapeHtml(config.origin);
  const environment = config.NODE_ENV === 'production' ? 'Production' : 'Development';
  const content = locked ? gate() : `${results(view)}<div class="workspace">${checkPanel(view)}${simulationPanel(config, ready)}</div>${config.AUTH_CLIENT_ADMIN_KEY ? clientAdminPanel(view, schoolSignedIn) : ''}`;
  return `<!doctype html>
<html lang="en"><head>
  <meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="dark">
  <title>Club Login Lab · PCSS Clubs Auth</title><style>${labStyles}</style>
</head><body><div class="shell">
  <header class="topbar"><div class="brand"><span class="mark" aria-hidden="true">✳</span><span>PCSS Clubs <span class="brand-sub">/ Auth</span></span></div>
    <div class="topbar-right"><span class="mono">${issuer}</span><span class="environment"><i class="env-dot" aria-hidden="true"></i>${environment}</span></div></header>
  <main><section class="hero"><p class="eyebrow">Identity readiness studio</p><h1>Make sign-in feel <em>certain.</em></h1>
    <p>Meet the Club Login Lab. Check a club registration, then follow an actual sign-in journey from club to Google and back. Every step ends with a plain-language result.</p>
    <div class="status-strip"><span><strong>01</strong> Check credentials</span><span><strong>02</strong> Try a club login</span><span><strong>03</strong> Review the proof</span></div>
  </section>${notice(view)}${content}</main>
  <footer class="foot"><div class="security"><span aria-hidden="true">◈</span> Stored client secrets cannot be viewed. New secrets appear once to administrators.</div>
    <div>Broker issuer <strong class="mono">${issuer}</strong></div></footer>
</div></body></html>`;
}

export async function renderLabPage(c: Context, config: AuthConfig, store: Store, view: LabView = {}, status: 200 | 400 | 401 | 429 | 503 = 200) {
  c.header('Cache-Control', 'no-store');
  c.header('Pragma', 'no-cache');
  // Native form POSTs can send Origin: null under no-referrer, breaking the
  // exact-origin CSRF check. same-origin retains the origin on local form posts
  // while suppressing the referrer on cross-origin requests.
  c.header('Referrer-Policy', 'same-origin');
  c.header('X-Content-Type-Options', 'nosniff');
  c.header('X-Frame-Options', 'DENY');
  c.header('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'");
  const locked = !labAuthorized(c, config);
  const ready = locked || view.issuedSecret ? false : await labReady(config, store);
  const schoolSignedIn = !locked && Boolean(await schoolUser(c, config, store));
  return c.html(document(config, view, locked, ready, schoolSignedIn), status);
}
