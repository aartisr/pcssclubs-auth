import type { Context } from 'hono';
import type { AuthConfig } from '../config.js';
import type { Store } from '../storage/store.js';
import { labReady, type LabCheck, type LabView } from './domain.js';
import { labAuthorized, writeLabCookie } from './security.js';
import { labStyles } from './styles.js';
import { schoolUser } from '../club-requests/identity.js';
import { newToken } from '../storage/crypto.js';

function escapeHtml(value: string) {
  const entities: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  return value.replace(/[&<>"']/g, character => entities[character]!);
}

function notice(view: LabView) {
  if (!view.message) return '';
  return `<div class="notice ${view.success ? 'notice-success' : 'notice-warn'}" role="${view.success ? 'status' : 'alert'}">
    <span aria-hidden="true">${view.success ? '✓' : '!'}</span><p><strong>${view.success ? 'Done.' : 'Next step.'}</strong> ${escapeHtml(view.message)}</p>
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
    <div class="panel-heading"><div><p class="eyebrow">Club setup result</p><h2 id="results-title">Registration check</h2></div>
      <span class="pill ${passed === view.checks.length ? 'pill-good' : 'pill-warn'}">${passed} of ${view.checks.length} passed</span></div>
    <ul class="result-list">${view.checks.map(checkRow).join('')}</ul>
    <p class="fine-print">This checks the broker's current registration. It does not modify a client or store the submitted secret.</p>
  </section>`;
}

function gate() {
  return `<section class="panel gate" aria-labelledby="gate-title">
    <div class="icon-tile" aria-hidden="true">✳</div><p class="eyebrow">Step 1 of 2</p>
    <h2 id="gate-title">Unlock the lab</h2>
    <p>Enter the Lab access key to open the sign-in tools. This key is different from your school account and any club client secret.</p>
    <form action="/lab/unlock" method="post">
      <label for="access-key">Access key</label>
      <input id="access-key" name="access_key" type="password" required autocomplete="off" minlength="32" placeholder="Enter your lab access key">
      <button class="primary" type="submit">Continue to the lab <span aria-hidden="true">→</span></button>
    </form>
    <p class="fine-print">After unlocking, sign in with your school Google account before issuing a client secret.</p>
  </section>`;
}

function checkPanel(view: LabView) {
  return `<section class="panel check-panel" id="check-client" aria-labelledby="check-title">
    <div class="panel-heading"><div><p class="eyebrow">Check an existing client</p><h2 id="check-title">Do these details match?</h2></div><span class="tiny-badge">Read only</span></div>
    <p class="lead">Enter the client details your website will use. We will compare them with the broker's registration. This check does not change anything.</p>
    <form action="/lab/check" method="post" autocomplete="off">
      <div class="field"><label for="client-id">Client ID</label>
        <input id="client-id" name="client_id" required maxlength="64" placeholder="robotics" value="${escapeHtml(view.clubId ?? '')}">
        <small>The ID issued to this website.</small></div>
      <div class="field"><label for="client-secret">Client secret</label>
        <input id="client-secret" name="client_secret" type="password" required maxlength="512" placeholder="Paste the club's client secret" autocomplete="new-password">
        <small>Checked securely on this broker; never shown in the result.</small></div>
      <div class="field"><label for="redirect-uri">Callback URL</label>
        <input id="redirect-uri" name="redirect_uri" type="url" required maxlength="512" placeholder="https://club.example.org/api/auth/callback" value="${escapeHtml(view.redirectUri ?? '')}">
        <small>Must match the website's registered sign-in callback exactly.</small></div>
      <div class="field"><label for="logout-uri">Post logout URL <span class="optional">optional</span></label>
        <input id="logout-uri" name="logout_uri" type="url" maxlength="512" placeholder="https://club.example.org/" value="${escapeHtml(view.logoutUri ?? '')}"></div>
      <button class="secondary" type="submit">Check registration <span aria-hidden="true">→</span></button>
    </form>
  </section>`;
}

function simulationPanel(config: AuthConfig, ready: boolean, schoolSignedIn: boolean, secretVisible: boolean, startToken: string | null) {
  const hint = config.NODE_ENV === 'production'
    ? 'Lab sign-in is not ready. Ask the site administrator to check AUTH_LAB_CLIENT_SECRET in Vercel Production and redeploy.'
    : 'The local memory fixture should be ready; check the broker configuration.';
  const label = schoolSignedIn ? 'School account verified' : ready ? 'Ready to sign in' : 'Setup needed';
  return `<section class="panel simulation" id="school-sign-in" aria-labelledby="simulation-title">
    <div class="panel-heading"><div><p class="eyebrow">Start here</p><h2 id="simulation-title">${schoolSignedIn ? 'You are signed in' : 'Sign in with your school account'}</h2></div>
      <span class="tiny-badge ${schoolSignedIn || ready ? 'ready' : ''}">${label}</span></div>
    <p class="lead">${schoolSignedIn
      ? 'Your school account is verified on this broker. You can now issue a client secret below or run the login check again.'
      : 'Use this button first. Google will verify your school account, and the Lab will check the broker sign-in before you create a client.'}</p>
    ${schoolSignedIn ? '<p class="signed-in" role="status"><span aria-hidden="true">✓</span> School sign-in complete</p>' : ''}
    ${ready && !secretVisible && startToken
      ? `<a class="primary" href="/lab/start?token=${encodeURIComponent(startToken)}">${schoolSignedIn ? 'Run sign-in check again' : 'Sign in with school Google'} <span aria-hidden="true">↗</span></a>`
      : `<p class="unavailable">${secretVisible ? 'Copy the one-time secret below before leaving this page.' : 'Sign-in is unavailable until Lab setup is complete.'}</p>`}
    <p class="fine-print">${secretVisible ? 'Copy your new client secret below before leaving this page.' : ready ? 'This also tests a one-time code and signed identity. No club credentials are used.' : hint}</p>
    <details class="how-it-works"><summary>What does this check?</summary><p>Google confirms your identity. The broker returns a one-time code to the Lab, which exchanges it and verifies the signed ID token.</p></details>
  </section>`;
}

function clientAdminPanel(view: LabView, schoolSignedIn: boolean) {
  if (!schoolSignedIn) return `<section class="panel client-admin" aria-labelledby="client-admin-title">
    <div class="panel-heading"><div><p class="eyebrow">Next step</p><h2 id="client-admin-title">Issue a client secret</h2></div><span class="tiny-badge">After sign-in</span></div>
    <p class="lead">First, <a href="#school-sign-in">sign in with your school account</a> above. The client form will appear here when you return.</p>
  </section>`;
  const issued = view.issuedSecret && view.clubId
    ? `<div class="issued-secret" role="status"><p class="eyebrow">Your next action</p><h3>Copy this secret now</h3>
        <p>Client ID: <strong>${escapeHtml(view.clubId)}</strong>. Save the secret in your website's server-side environment. It is shown only on this page and cannot be retrieved later.</p>
        <label for="issued-secret">Client secret</label><input id="issued-secret" readonly value="${escapeHtml(view.issuedSecret)}" autocomplete="off"></div>`
    : '';
  return `<section class="panel client-admin" aria-labelledby="client-admin-title">
    <div class="panel-heading"><div><p class="eyebrow">Step 2</p><h2 id="client-admin-title">Issue a client secret</h2></div><span class="tiny-badge ready">School sign-in complete</span></div>
    <p class="lead">Enter the website's exact callback URL and your separate administrator key. The new secret will appear once.</p>
    ${issued}
    <form class="create-form" action="/lab/clients" method="post" autocomplete="off">
      <h3>Create a website client</h3>
      <p class="fine-print">For the central portal, the values below are ready to use. For another club, replace them with that club's own ID and URLs.</p>
      <div class="field"><label for="new-client-id">Client ID</label><input id="new-client-id" name="client_id" required maxlength="64" value="portal-prod"><small>A short, unique ID for this website.</small></div>
      <div class="field"><label for="new-display-name">Website name</label><input id="new-display-name" name="display_name" required maxlength="120" value="Pioneer Clubs portal"></div>
      <div class="field"><label for="new-redirect-uri">Sign-in callback URL</label><input id="new-redirect-uri" name="redirect_uri" type="url" required maxlength="512" value="https://pcssclubs.org/api/auth/callback"><small>Get this exact URL from the website's auth settings.</small></div>
      <div class="field"><label for="new-logout-uri">Post logout URL <span class="optional">optional</span></label><input id="new-logout-uri" name="logout_uri" type="url" maxlength="512" value="https://pcssclubs.org/"></div>
      <div class="field"><label for="create-admin-key">Administrator key</label><input id="create-admin-key" name="admin_key" type="password" required autocomplete="off"></div>
      <button class="primary" name="action" value="create" type="submit">Create client and show secret <span aria-hidden="true">→</span></button>
    </form>
    <details class="advanced"><summary>Already have a client? Rotate a lost secret</summary><form action="/lab/clients" method="post" autocomplete="off">
      <h3>Rotate a lost secret</h3><p class="fine-print">The old secret remains valid for one hour. Update the application's server-side setting and redeploy within that time.</p>
      <div class="field"><label for="rotate-client-id">Existing client ID</label><input id="rotate-client-id" name="client_id" required maxlength="64" placeholder="portal-prod"></div>
      <div class="field"><label for="confirm-client-id">Type the client ID again to confirm</label><input id="confirm-client-id" name="confirm_client_id" required maxlength="64"></div>
      <div class="field"><label for="rotate-admin-key">Administrator key</label><input id="rotate-admin-key" name="admin_key" type="password" required autocomplete="off"></div>
      <button class="secondary" name="action" value="rotate" type="submit">Rotate and show new secret <span aria-hidden="true">→</span></button>
    </form></details>
    <p class="admin-link"><a href="/lab/requests">Manage club-owner credential requests →</a></p>
  </section>`;
}

function document(config: AuthConfig, view: LabView, locked: boolean, ready: boolean, schoolSignedIn: boolean, startToken: string | null) {
  const issuer = escapeHtml(config.origin);
  const environment = config.NODE_ENV === 'production' ? 'Production' : 'Development';
  const secretVisible = Boolean(view.issuedSecret);
  const stage = locked ? 0 : secretVisible ? 3 : schoolSignedIn ? 2 : 1;
  const content = locked ? gate() : `${results(view)}<div class="journey">${simulationPanel(config, ready, schoolSignedIn, secretVisible, startToken)}${config.AUTH_CLIENT_ADMIN_KEY ? clientAdminPanel(view, schoolSignedIn) : ''}${checkPanel(view)}</div>`;
  return `<!doctype html>
<html lang="en"><head>
  <meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="dark">
  <title>Club Login Lab · PCSS Clubs Auth</title><style>${labStyles}</style>
</head><body><a class="skip-link" href="#main-content">Skip to main content</a><div class="shell">
  <header class="topbar"><div class="brand"><span class="mark" aria-hidden="true">✳</span><span>PCSS Clubs <span class="brand-sub">/ Auth</span></span></div>
    <div class="topbar-right"><span class="mono">${issuer}</span><span class="environment"><i class="env-dot" aria-hidden="true"></i>${environment}</span></div></header>
  <main id="main-content"><section class="hero"><p class="eyebrow">Club Login Lab</p><h1>Get your website <em>ready for sign-in.</em></h1>
    <p>Follow the steps to sign in with your school account, issue a website client secret, and check its registration.</p>
    <ol class="status-strip" aria-label="Setup progress"><li class="${stage >= 1 ? 'current' : ''}"><strong>1</strong> ${locked ? 'Unlock lab' : 'School sign-in'}</li><li class="${stage >= 2 ? 'current' : ''}"><strong>2</strong> Issue client secret</li><li class="${stage >= 3 ? 'current' : ''}"><strong>3</strong> Check registration</li></ol>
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
  const ready = !locked && await labReady(config, store);
  const schoolSignedIn = !locked && Boolean(await schoolUser(c, config, store));
  const startToken = !locked && ready && !view.issuedSecret ? newToken() : null;
  if (startToken) writeLabCookie(c, config, 'start', startToken, 300);
  const displayedView = view.simulationSucceeded && config.AUTH_CLIENT_ADMIN_KEY && !schoolSignedIn
    ? { ...view, success: false, message: 'The club sign-in test worked, but this account cannot manage clients. Sign in again with a verified account from an allowed school domain.' }
    : view;
  return c.html(document(config, displayedView, locked, ready, schoolSignedIn, startToken), status);
}
