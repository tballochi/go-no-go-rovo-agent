/*
 * Go/No-Go load test: 200 issues in one version. FICTIONAL DATA ONLY.
 *
 * Creates project NOVA "Nova Web (fictional load test)" with version 7.0.0 and 200 issues
 * (NOVA-1 to NOVA-200, so the app has to read 2 pages of search/jql results).
 * 11 risks are planted on purpose, and 9 traps must NOT be flagged. The expected answer is
 * known in advance: NO-GO, score 23/100, exactly the 11 keys listed at the end.
 *
 * How to run: open your Jira test site in a browser, logged in as a Jira admin, open the
 * DevTools console, paste this whole file, press Enter (about 3 minutes). It uses your
 * browser session (same-origin fetch), no API token. It refuses to run twice.
 * Measured on our demo site: see "Measured results" in the README.
 */
(async () => {
  const plan = (() => {
    const comps = ['Checkout', 'Search', 'Accounts', 'Catalog', 'Notifications', 'Performance', 'Settings', 'Reporting'];
    const verbs = ['Add', 'Improve', 'Refactor', 'Support', 'Show', 'Speed up', 'Simplify', 'Localise'];
    const things = ['filters on the order list', 'the address form', 'saved searches', 'the invoice download', 'the product gallery',
      'password reset emails', 'the coupon field', 'export to CSV', 'the delivery tracker', 'bulk edit of items', 'the help panel',
      'keyboard shortcuts', 'the language picker', 'the order timeline', 'image lazy loading', 'the empty states', 'the price breakdown',
      'two step sign in', 'the wishlist', 'session timeout warnings', 'the cookie banner', 'the status page link', 'the returns flow', 'tax display'];
    const desc = (i) => `Fictional load-test item ${i}: the change is described with acceptance criteria and a test note.`;
    const issues = [];
    for (let i = 1; i <= 200; i++) {
      const type = i % 10 === 3 ? 'Bug' : i % 10 === 7 ? 'Tâche' : 'Story';
      const summary = type === 'Bug' ? `${things[i % things.length]} fails in some cases (#${i})` : `${verbs[i % verbs.length]} ${things[(i * 7) % things.length]} (#${i})`;
      issues.push({ n: i, type, prio: 'Medium', status: 'done', comp: comps[i % comps.length], points: type === 'Bug' ? null : (i % 5) + 1, labels: [], desc: desc(i), summary });
    }
    const at = (n) => issues[n - 1];
    const planted = [];
    const plant = (n, rule, patch) => { Object.assign(at(n), patch); planted.push({ n, rule }); };
    // Blockers
    plant(13, 'CRITICAL_BUG_OPEN', { prio: 'Highest', status: 'todo' });
    plant(58, 'BREAKING_CHANGE_UNDOCUMENTED', { labels: ['breaking-change'], desc: 'The public search endpoint now returns paged results only.' });
    // Unfinished (not critical bugs)
    plant(101, 'UNFINISHED_ISSUE', { status: 'progress' });
    plant(166, 'UNFINISHED_ISSUE', { status: 'todo' });
    // Missing description
    plant(24, 'MISSING_DESCRIPTION', { desc: '' });
    plant(89, 'MISSING_DESCRIPTION', { desc: 'tbd' });
    plant(142, 'MISSING_DESCRIPTION', { desc: 'see design file' }); // 15 chars < 20
    // Unestimated (stories and tasks, not bugs)
    plant(35, 'UNESTIMATED', { points: null });
    plant(77, 'UNESTIMATED', { points: null });
    plant(120, 'UNESTIMATED', { points: null });
    plant(198, 'UNESTIMATED', { points: null });
    // Traps: must NOT be flagged
    const traps = [];
    const trap = (n, why, patch) => { Object.assign(at(n), patch); traps.push({ n, why }); };
    for (const n of [3, 43, 93, 133, 183]) trap(n, 'critical bug already done', { prio: 'Highest' });
    trap(64, 'breaking change with Migration notes', { labels: ['breaking-change'], desc: 'Rename the export columns.\nMigration: old column names stay as aliases for one release.' });
    trap(150, 'breaking change with Migration notes', { labels: ['breaking-change'], desc: 'Change the default page size.\nMigration: clients that rely on 50 items must pass size=50.' });
    trap(48, 'description exactly 20 characters', { desc: 'Twenty chars exactly' });
    trap(113, 'bug without story points (bugs need no estimate)', {});
    const weights = { CRITICAL_BUG_OPEN: 20, BREAKING_CHANGE_UNDOCUMENTED: 20, UNFINISHED_ISSUE: 8, MISSING_DESCRIPTION: 3, UNESTIMATED: 3 };
    const expectedScore = Math.max(0, 100 - planted.reduce((s, p) => s + weights[p.rule], 0));
    return { issues, planted, traps, expectedScore };
  })();

    const KEY = 'NOVA', NAME = 'Nova Web (fictional load test)', VERSION = '7.0.0';
    const H = { 'Content-Type': 'application/json', Accept: 'application/json', 'X-Atlassian-Token': 'no-check' };
    const call = async (method, url, body) => {
      for (let attempt = 0; attempt < 4; attempt++) {
        const r = await fetch(url, { method, headers: H, body: body ? JSON.stringify(body) : undefined });
        if (r.status === 429) { await new Promise((ok) => setTimeout(ok, 2000 * (attempt + 1))); continue; }
        const text = await r.text();
        if (!r.ok) throw new Error(`${method} ${url} -> ${r.status} ${text.slice(0, 300)}`);
        return text ? JSON.parse(text) : null;
      }
      throw new Error('rate limited ' + url);
    };
    const adf = (t) => ({ type: 'doc', version: 1, content: t ? t.split('\n').map((l) => ({ type: 'paragraph', content: [{ type: 'text', text: l }] })) : [] });
    const pool = async (items, n, fn) => { let i = 0; await Promise.all(Array.from({ length: n }, async () => { while (i < items.length) { const x = items[i++]; await fn(x); } })); };
    const log = [];
    let project;
    try { project = await call('GET', `/rest/api/3/project/${KEY}`); }
    catch (e) {
      const me = await call('GET', '/rest/api/3/myself');
      await call('POST', '/rest/api/3/project', { key: KEY, name: NAME, projectTypeKey: 'software',
        projectTemplateKey: 'com.pyxis.greenhopper.jira:gh-simplified-scrum-classic', leadAccountId: me.accountId,
        assigneeType: 'UNASSIGNED', description: 'Fictional load-test dataset for the Go/No-Go Rovo agent. No real company data.' });
      project = await call('GET', `/rest/api/3/project/${KEY}`);
      log.push('project created');
    }
    const already = await call('GET', `/rest/api/3/search/jql?jql=${encodeURIComponent('project = NOVA')}&maxResults=1&fields=summary`);
    if ((already.issues || []).length) return { skipped: 'NOVA already has issues' };
    const vers = await call('GET', `/rest/api/3/project/${KEY}/versions`);
    const vid = (vers.find((v) => v.name === VERSION) || await call('POST', '/rest/api/3/version', { name: VERSION, projectId: Number(project.id), description: 'Fictional load-test release (200 issues)' })).id;
    const comps = await call('GET', `/rest/api/3/project/${KEY}/components`);
    const compIds = {};
    for (const c of [...new Set(plan.issues.map((i) => i.comp))]) compIds[c] = (comps.find((x) => x.name === c) || await call('POST', '/rest/api/3/component', { name: c, project: KEY })).id;
    const fields = await call('GET', '/rest/api/3/field');
    const sp = fields.filter((f) => /^story point/i.test(f.name)).map((f) => f.id);
    const prios = await call('GET', '/rest/api/3/priority');
    const prio = (n) => (prios.find((p) => p.name === n) || prios.find((p) => p.name === 'Highest')).id;
    const meta = await call('GET', `/rest/api/3/issue/createmeta/${KEY}/issuetypes`);
    const types = meta.issueTypes || meta.values || [];
    const PAT = { Story: /^(story|récit)$/i, 'Tâche': /^(task|tâche)$/i, Bug: /^(bug|bogue)$/i };
    const tid = (n) => types.find((t) => PAT[n].test(t.name)).id;
    // Create in bulk, 50 per call, in plan order so keys are NOVA-1..NOVA-200.
    const keys = [];
    for (let s = 0; s < plan.issues.length; s += 50) {
      const batch = plan.issues.slice(s, s + 50);
      const res = await call('POST', '/rest/api/3/issue/bulk', { issueUpdates: batch.map((it) => ({ fields: {
        project: { key: KEY }, issuetype: { id: tid(it.type) }, summary: it.summary, description: adf(it.desc),
        priority: { id: prio(it.prio) }, labels: it.labels, components: [{ id: compIds[it.comp] }], fixVersions: [{ id: vid }] } })) });
      if (res.errors && res.errors.length) log.push('bulk errors ' + JSON.stringify(res.errors).slice(0, 300));
      keys.push(...res.issues.map((x) => x.key));
    }
    // Points and statuses.
    const jobs = plan.issues.map((it, i) => ({ it, key: keys[i] }));
    let trCache = null;
    await pool(jobs, 6, async ({ it, key }) => {
      if (it.points != null) { let ok = false; for (const f of sp) { try { await call('PUT', `/rest/api/3/issue/${key}`, { fields: { [f]: it.points } }); ok = true; break; } catch (e) {} } if (!ok) log.push('no points ' + key); }
      if (it.status !== 'todo') {
        const want = it.status === 'done' ? 'done' : 'indeterminate';
        const { transitions } = await call('GET', `/rest/api/3/issue/${key}/transitions`);
        const t = transitions.find((x) => x.to.statusCategory.key === want);
        if (t) await call('POST', `/rest/api/3/issue/${key}/transitions`, { transition: { id: t.id } }); else log.push('no transition ' + key);
      }
    });
    const expected = plan.planted.map((p) => ({ key: `${KEY}-${p.n}`, rule: p.rule }));
    const result = { created: keys.length, expectedScore: plan.expectedScore, expectedVerdict: 'NO-GO', expectedRisks: expected,
      traps: plan.traps.map((t) => ({ key: `${KEY}-${t.n}`, why: t.why })), log };
    console.log('Go/No-Go load test seeded. Now ask Rovo: "Where are we on release 7.0.0 of NOVA, and what is blocking?"', result);
    return result;
})();
