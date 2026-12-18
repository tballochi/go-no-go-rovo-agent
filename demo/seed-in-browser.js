/*
 * Go/No-Go demo dataset seeder. FICTIONAL DATA ONLY.
 *
 * Creates two releases in a Jira project:
 *   - 2.4.0 "red":  15 issues with planted risks (the ground truth below).
 *   - 2.5.0 "green": 10 clean, shipped issues.
 *
 * How to run: open your Jira site in a browser while logged in as a Jira admin,
 * open the DevTools console, paste this whole file, press Enter.
 * It uses your browser session (same-origin fetch), no API token needed.
 *
 * Every summary, component and description below is invented for the demo.
 */
(async () => {
  const PROJECT_KEY = 'ORB'; // change if your demo project has another key
  const PROJECT_NAME = 'Orbit Mobile (fictional demo data)'; // must be unique on the site

  // ---------------------------------------------------------------------------
  // Ground truth: the risks planted in 2.4.0. The agent must find all of them.
  // RULE ids match src/scoring.js.
  // ---------------------------------------------------------------------------
  const PLANTED = [
    { ref: 'pay-crash', rule: 'CRITICAL_BUG_OPEN' },
    { ref: 'push-twice', rule: 'CRITICAL_BUG_OPEN' },
    { ref: 'legacy-login', rule: 'BREAKING_CHANGE_UNDOCUMENTED' },
    { ref: 'dark-mode', rule: 'UNFINISHED_ISSUE' },
    { ref: 'promo-banner', rule: 'MISSING_DESCRIPTION' },
    { ref: 'cache-cleanup', rule: 'MISSING_DESCRIPTION' },
    { ref: 'referral', rule: 'UNESTIMATED' },
    { ref: 'widget', rule: 'UNESTIMATED' },
  ];

  // status: todo | progress | done. points: null = not estimated.
  const ISSUES = [
    // ----- 2.4.0 (red) -----
    { ref: 'pay-crash', v: '2.4.0', type: 'Bug', prio: 'Critique', status: 'todo', comp: 'Payments',
      summary: 'Payment confirmation screen crashes on Android 14 when a card is declined',
      desc: 'Steps: add a test card that is declined, confirm payment. The app closes. Seen on Android 14 test devices only.' },
    { ref: 'push-twice', v: '2.4.0', type: 'Bug', prio: 'Highest', status: 'progress', comp: 'Notifications',
      summary: 'Push notifications are delivered twice after the app resumes from background',
      desc: 'When the app resumes, the notification listener registers again, so each push is shown twice.' },
    { ref: 'legacy-login', v: '2.4.0', type: 'Story', prio: 'High', status: 'done', comp: 'Authentication', labels: ['breaking-change'], points: 5,
      summary: 'Remove the legacy v1 login endpoint',
      desc: 'The mobile client now only calls the v2 login endpoint. The v1 endpoint is switched off server side.' },
    { ref: 'notif-keys', v: '2.4.0', type: 'Story', prio: 'Medium', status: 'done', comp: 'Notifications', labels: ['breaking-change'], points: 3,
      summary: 'Rename notification preference keys to the new naming scheme',
      desc: 'Preference keys move from snake_case to dotted names.\nMigration: existing preferences are converted on first launch. Integrators reading the old keys must switch to the new names listed in the settings schema.' },
    { ref: 'dark-mode', v: '2.4.0', type: 'Story', prio: 'Medium', status: 'progress', comp: 'Settings', points: 8,
      summary: 'Dark mode for the settings screens',
      desc: 'Apply the dark theme tokens to all settings screens, including the account and privacy pages.' },
    { ref: 'promo-banner', v: '2.4.0', type: 'Story', prio: 'Low', status: 'done', comp: 'Onboarding', points: 2,
      summary: 'Seasonal promo banner on the home screen', desc: '' },
    { ref: 'cache-cleanup', v: '2.4.0', type: 'Tâche', prio: 'Low', status: 'done', comp: 'Performance', points: 1,
      summary: 'Clean up the image cache on low storage', desc: 'tbd' },
    { ref: 'referral', v: '2.4.0', type: 'Story', prio: 'Medium', status: 'done', comp: 'Onboarding', points: null,
      summary: 'Referral code field during sign up',
      desc: 'New users can enter a referral code on the last sign up step. Invalid codes show an inline error.' },
    { ref: 'widget', v: '2.4.0', type: 'Story', prio: 'Medium', status: 'done', comp: 'Notifications', points: null,
      summary: 'Home screen widget showing the next delivery',
      desc: 'A small widget shows the next delivery date and its status. Tapping it opens the order page.' },
    { ref: 'apple-pay', v: '2.4.0', type: 'Story', prio: 'High', status: 'done', comp: 'Payments', points: 5,
      summary: 'Pay with saved cards in one tap',
      desc: 'Users with a saved card can pay from the cart in one tap, with a confirmation sheet.' },
    { ref: 'cold-start', v: '2.4.0', type: 'Tâche', prio: 'Medium', status: 'done', comp: 'Performance', points: 3,
      summary: 'Reduce cold start time by deferring analytics init',
      desc: 'Analytics now initialises after the first screen is drawn instead of at launch.' },
    { ref: 'onboard-skip', v: '2.4.0', type: 'Story', prio: 'Low', status: 'done', comp: 'Onboarding', points: 2,
      summary: 'Let users skip the onboarding tour',
      desc: 'A skip link is shown on every onboarding slide. Skipping marks the tour as seen.' },
    { ref: 'receipt-bug', v: '2.4.0', type: 'Bug', prio: 'Medium', status: 'done', comp: 'Payments',
      summary: 'Receipt email shows the wrong currency symbol for CHF',
      desc: 'Receipts for CHF orders used the euro symbol. The currency formatter now uses the order locale.' },
    { ref: 'session-bug', v: '2.4.0', type: 'Bug', prio: 'High', status: 'done', comp: 'Authentication',
      summary: 'Session expires too early after changing the password',
      desc: 'After a password change the refresh token was revoked twice. Only the old token is now revoked.' },
    { ref: 'a11y-labels', v: '2.4.0', type: 'Tâche', prio: 'Medium', status: 'done', comp: 'Settings', points: 2,
      summary: 'Add screen reader labels to settings toggles',
      desc: 'Every toggle in settings now has an accessible label and state announcement.' },

    // ----- 2.5.0 (green) -----
    { ref: 'g-wallet', v: '2.5.0', type: 'Story', prio: 'High', status: 'done', comp: 'Payments', points: 5,
      summary: 'Split a payment between two saved cards',
      desc: 'Users can split the cart total between two saved cards on the payment sheet.' },
    { ref: 'g-2fa', v: '2.5.0', type: 'Story', prio: 'High', status: 'done', comp: 'Authentication', points: 5,
      summary: 'Optional two step verification with an authenticator app',
      desc: 'Users can turn on two step verification in security settings using any TOTP app.' },
    { ref: 'g-api', v: '2.5.0', type: 'Story', prio: 'Medium', status: 'done', comp: 'Authentication', labels: ['breaking-change'], points: 3,
      summary: 'Shorter access token lifetime',
      desc: 'Access tokens now expire after 15 minutes instead of 60.\nMigration: clients must refresh tokens using the existing refresh flow. No new endpoint is needed.' },
    { ref: 'g-digest', v: '2.5.0', type: 'Story', prio: 'Medium', status: 'done', comp: 'Notifications', points: 3,
      summary: 'Weekly digest notification',
      desc: 'An opt in weekly notification summarises open orders and saved items.' },
    { ref: 'g-quiet', v: '2.5.0', type: 'Story', prio: 'Low', status: 'done', comp: 'Notifications', points: 2,
      summary: 'Quiet hours for push notifications',
      desc: 'Users can pick a time range during which pushes are held and delivered afterwards.' },
    { ref: 'g-scroll', v: '2.5.0', type: 'Tâche', prio: 'Medium', status: 'done', comp: 'Performance', points: 3,
      summary: 'Smoother scrolling in the order history list',
      desc: 'The order history list now recycles rows and loads images lazily.' },
    { ref: 'g-lang', v: '2.5.0', type: 'Story', prio: 'Medium', status: 'done', comp: 'Settings', points: 2,
      summary: 'Choose the app language independently of the phone',
      desc: 'A language picker in settings overrides the system language for the app only.' },
    { ref: 'g-welcome', v: '2.5.0', type: 'Story', prio: 'Low', status: 'done', comp: 'Onboarding', points: 2,
      summary: 'Personalised welcome screen after sign up',
      desc: 'The first screen after sign up greets the user by first name and suggests three next steps.' },
    { ref: 'g-tz-bug', v: '2.5.0', type: 'Bug', prio: 'Medium', status: 'done', comp: 'Notifications',
      summary: 'Delivery reminders ignore daylight saving time',
      desc: 'Reminders were sent one hour late after the clock change. Times are now stored in UTC.' },
    { ref: 'g-crash-bug', v: '2.5.0', type: 'Bug', prio: 'High', status: 'done', comp: 'Payments',
      summary: 'Crash when rotating the device on the payment sheet',
      desc: 'The payment sheet lost its state on rotation. State is now saved and restored.' },
  ];

  // --- helpers --------------------------------------------------------------
  const H = { 'Content-Type': 'application/json', Accept: 'application/json', 'X-Atlassian-Token': 'no-check' };
  const call = async (method, url, body) => {
    const r = await fetch(url, { method, headers: H, body: body ? JSON.stringify(body) : undefined });
    const text = await r.text();
    if (!r.ok) throw new Error(`${method} ${url} -> ${r.status} ${text.slice(0, 300)}`);
    return text ? JSON.parse(text) : null;
  };
  // Turn plain text (lines) into Atlassian Document Format paragraphs.
  const adf = (text) => ({
    type: 'doc', version: 1,
    content: text ? text.split('\n').map((line) => ({ type: 'paragraph', content: [{ type: 'text', text: line }] })) : [],
  });

  // Project: create it if it does not exist yet (needs Jira admin rights).
  let project;
  try {
    project = await call('GET', `/rest/api/3/project/${PROJECT_KEY}`);
  } catch (e) {
    const me = await call('GET', '/rest/api/3/myself');
    await call('POST', '/rest/api/3/project', {
      key: PROJECT_KEY,
      name: PROJECT_NAME,
      projectTypeKey: 'software',
      projectTemplateKey: 'com.pyxis.greenhopper.jira:gh-simplified-scrum-classic',
      leadAccountId: me.accountId,
      assigneeType: 'UNASSIGNED',
      description: 'Fictional demo dataset for the Go/No-Go Rovo agent. No real company data.',
    });
    project = await call('GET', `/rest/api/3/project/${PROJECT_KEY}`);
  }

  // Refuse to seed twice: a second run would duplicate every issue.
  const already = await call('GET', `/rest/api/3/search/jql?jql=${encodeURIComponent(`project = "${PROJECT_KEY}"`)}&maxResults=1&fields=summary`);
  if ((already.issues || []).length > 0) {
    console.warn(`Project ${PROJECT_KEY} already has issues: nothing seeded. Use a new key to seed again.`);
    return { skipped: true };
  }

  // Versions (idempotent: reuse if they exist).
  const existingVersions = await call('GET', `/rest/api/3/project/${PROJECT_KEY}/versions`);
  const versionIds = {};
  for (const name of ['2.4.0', '2.5.0']) {
    const found = existingVersions.find((v) => v.name === name);
    versionIds[name] = found ? found.id
      : (await call('POST', '/rest/api/3/version', { name, projectId: Number(project.id), description: 'Fictional demo release' })).id;
  }

  // Components (themes for the release notes).
  const existingComps = await call('GET', `/rest/api/3/project/${PROJECT_KEY}/components`);
  const compIds = {};
  for (const name of [...new Set(ISSUES.map((i) => i.comp))]) {
    const found = existingComps.find((c) => c.name === name);
    compIds[name] = found ? found.id : (await call('POST', '/rest/api/3/component', { name, project: PROJECT_KEY })).id;
  }

  // Story points field: discovered by name, like the app does.
  const fields = await call('GET', '/rest/api/3/field');
  const spFieldIds = fields.filter((f) => /^story point/i.test(f.name)).map((f) => f.id);

  // Priorities: send ids, not names (names are localised and can be rejected).
  // "Critique" is a site-specific priority; fall back to "Highest" if absent.
  const priorities = await call('GET', '/rest/api/3/priority');
  const prioId = (name) => {
    const p = priorities.find((x) => x.name === name) || priorities.find((x) => x.name === 'Highest');
    return p.id;
  };

  // Issue types: resolve ids by name pattern, so English and French sites both work.
  const meta = await call('GET', `/rest/api/3/issue/createmeta/${PROJECT_KEY}/issuetypes`);
  const siteTypes = meta.issueTypes || meta.values || [];
  const TYPE_PATTERNS = { Story: /^(story|récit)$/i, 'Tâche': /^(task|tâche)$/i, Bug: /^(bug|bogue)$/i };
  const typeId = (name) => {
    const t = siteTypes.find((x) => TYPE_PATTERNS[name].test(x.name));
    if (!t) throw new Error(`Issue type ${name} not found in ${PROJECT_KEY}: ${siteTypes.map((x) => x.name).join(', ')}`);
    return t.id;
  };

  const created = {};
  const log = [];
  for (const it of ISSUES) {
    const res = await call('POST', '/rest/api/3/issue', {
      fields: {
        project: { key: PROJECT_KEY },
        issuetype: { id: typeId(it.type) },
        summary: it.summary,
        description: adf(it.desc),
        priority: { id: prioId(it.prio) },
        labels: it.labels || [],
        components: [{ id: compIds[it.comp] }],
        fixVersions: [{ id: versionIds[it.v] }],
      },
    });
    created[it.ref] = res.key;

    // Story points: may not be on the create screen, so set them with an edit.
    if (it.points != null) {
      let ok = false;
      for (const fid of spFieldIds) {
        try { await call('PUT', `/rest/api/3/issue/${res.key}`, { fields: { [fid]: it.points } }); ok = true; } catch (e) { /* field not on screen */ }
      }
      if (!ok) log.push(`WARN ${res.key}: could not set story points`);
    }

    // Status: move with the first transition whose target matches the wanted category.
    if (it.status !== 'todo') {
      const wanted = it.status === 'done' ? 'done' : 'indeterminate';
      const { transitions } = await call('GET', `/rest/api/3/issue/${res.key}/transitions`);
      const t = transitions.find((x) => x.to.statusCategory.key === wanted);
      if (t) await call('POST', `/rest/api/3/issue/${res.key}/transitions`, { transition: { id: t.id } });
      else log.push(`WARN ${res.key}: no transition to ${wanted}`);
    }
  }

  const groundTruth = PLANTED.map((p) => ({ key: created[p.ref], rule: p.rule }));
  console.log('Go/No-Go seed done', { created, groundTruth, log });
  return { created, groundTruth, log };
})();
