/**
 * frontend/index.jsx
 *
 * The "Release gate" page, shown as a tab in every Jira project (jira:projectPage).
 * Built with UI Kit (@forge/react) only: Forge renders these components natively
 * in Jira, so the page looks and behaves like the rest of Jira.
 *
 * What it shows, with no question to type:
 *  - every open version of the project, with its verdict, score and blockers;
 *  - for the selected version: the score arithmetic, every risk with a link to
 *    its issue, what changed since the last recorded decision, and the decision trail.
 *
 * The page is read only. Data comes from the resolver (src/resolver.js), which
 * reuses the exact code of the Rovo actions, so the page and the agent always agree.
 */
import React, { useEffect, useState } from 'react';
import ForgeReconciler, {
  Box, Button, DynamicTable, EmptyState, Heading, Inline, Link, Lozenge, ProgressBar,
  SectionMessage, Spinner, Stack, Strong, Tab, TabList, TabPanel, Tabs, Text, Code, Badge, List, ListItem, xcss,
} from '@forge/react';
import { invoke } from '@forge/bridge';

// ---------- small presentational helpers ----------

/** GO in green, NO-GO in red, as Jira lozenges. */
const Verdict = ({ verdict, bold = true }) => (
  <Lozenge appearance={verdict === 'GO' ? 'success' : 'removed'} isBold={bold}>{verdict}</Lozenge>
);

const SEVERITY = { blocker: 'removed', major: 'moved', minor: 'default' };
const Severity = ({ severity }) => <Lozenge appearance={SEVERITY[severity] || 'default'}>{severity}</Lozenge>;

/** "+8", "-3", "0" with a colour that says better or worse. */
const Delta = ({ value }) => (
  <Lozenge appearance={value > 0 ? 'success' : value < 0 ? 'removed' : 'default'} isBold>{value > 0 ? `+${value} points` : `${value} points`}</Lozenge>
);

const card = xcss({
  padding: 'space.200',
  borderRadius: 'border.radius.200',
  borderWidth: 'border.width',
  borderStyle: 'solid',
  borderColor: 'color.border',
  backgroundColor: 'elevation.surface.raised',
});

// ---------- overview table ----------

function OverviewTable({ rows, selectedId, onOpen }) {
  const head = {
    cells: [
      { key: 'version', content: 'Version', isSortable: true },
      { key: 'date', content: 'Release date', isSortable: true },
      { key: 'verdict', content: 'Verdict' },
      { key: 'score', content: 'Score', isSortable: true },
      { key: 'blockers', content: 'Blockers', isSortable: true },
      { key: 'done', content: 'Done' },
      { key: 'last', content: 'Last decision' },
      { key: 'open', content: '' },
    ],
  };
  const tableRows = rows.map((v) => ({
    key: v.id,
    cells: [
      { key: v.name, content: <Strong>{v.name}</Strong> },
      { key: v.releaseDate || '9999', content: v.releaseDate || 'No date' },
      { key: v.verdict, content: <Verdict verdict={v.verdict} /> },
      { key: v.score, content: `${v.score} / 100` },
      { key: v.blockers, content: v.blockers > 0 ? <Badge appearance="important">{v.blockers}</Badge> : <Badge>0</Badge> },
      { key: v.done, content: `${v.done} / ${v.issues}` },
      { key: v.lastDecision?.at || '', content: v.lastDecision ? `${v.lastDecision.at}: ${v.lastDecision.verdict} ${v.lastDecision.score}` : 'None yet' },
      { key: 'open', content: <Button appearance={v.id === selectedId ? 'primary' : 'subtle'} onClick={() => onOpen(v.id)}>{v.id === selectedId ? 'Shown below' : 'Open'}</Button> },
    ],
  }));
  return <DynamicTable head={head} rows={tableRows} emptyView="No open version in this project." />;
}

// ---------- "since the last decision" ----------

function SinceLastDecision({ comparison }) {
  if (!comparison) {
    return (
      <SectionMessage appearance="discovery" title="No decision recorded yet for this version">
        <Text>Ask Go/No-Go in Rovo Chat to publish the decision record. From then on, this page shows what changed since that decision.</Text>
      </SectionMessage>
    );
  }
  const c = comparison;
  const title = c.unchanged
    ? `Nothing changed since the last decision (${c.since})`
    : `Since the last decision (${c.since}): ${c.before.verdict} ${c.before.score} to ${c.after.verdict} ${c.after.score}`;
  return (
    <SectionMessage appearance={c.unchanged ? 'information' : c.delta >= 0 ? 'success' : 'warning'} title={title}>
      <Stack space="space.100">
        <Inline space="space.100" alignBlock="center">
          <Text>Score change</Text>
          <Delta value={c.delta} />
          {c.verdictChanged ? <Text>Verdict changed: <Verdict verdict={c.before.verdict} bold={false} /> to <Verdict verdict={c.after.verdict} /></Text> : null}
        </Inline>
        {c.clearedRisks.length > 0 ? (
          <Stack space="space.050">
            <Strong>Cleared ({c.clearedRisks.length})</Strong>
            <List type="unordered">
              {c.clearedRisks.map((r) => <ListItem key={`${r.key}${r.rule}`}>{`${r.key}: ${r.title}, ${r.how}`}</ListItem>)}
            </List>
          </Stack>
        ) : null}
        {c.newRisks.length > 0 ? (
          <Stack space="space.050">
            <Strong>New risks ({c.newRisks.length})</Strong>
            <List type="unordered">
              {c.newRisks.map((r) => <ListItem key={`${r.key}${r.rule}`}>{`${r.key}: ${r.title} (${r.severity}). ${r.detail}`}</ListItem>)}
            </List>
          </Stack>
        ) : null}
        {c.issuesAdded.length > 0 ? <Text>Added to the version: {c.issuesAdded.join(', ')}</Text> : null}
        {c.issuesRemoved.length > 0 ? <Text>Taken out of the version: {c.issuesRemoved.join(', ')}</Text> : null}
        {c.rulesChanged.length > 0 ? <Text>Rules changed: {c.rulesChanged.join('; ')}</Text> : null}
        {c.lastRecordUrl ? <Link href={c.lastRecordUrl} openNewTab>Open the last decision record in Confluence</Link> : null}
      </Stack>
    </SectionMessage>
  );
}

// ---------- detail of one version ----------

function RisksTable({ findings }) {
  const head = {
    cells: [
      { key: 'issue', content: 'Issue', isSortable: true },
      { key: 'severity', content: 'Severity', isSortable: true },
      { key: 'rule', content: 'Rule' },
      { key: 'detail', content: 'Why' },
      { key: 'weight', content: 'Points', isSortable: true },
    ],
  };
  const rank = { blocker: 0, major: 1, minor: 2 };
  const rows = findings.map((f, index) => ({
    key: `${f.key}-${f.rule}-${index}`,
    cells: [
      { key: f.key, content: f.url ? <Link href={f.url} openNewTab>{f.key}</Link> : f.key },
      { key: rank[f.severity], content: <Severity severity={f.severity} /> },
      { key: f.rule, content: f.title },
      { key: f.detail, content: f.detail },
      { key: f.weight, content: `-${f.weight}` },
    ],
  }));
  return <DynamicTable head={head} rows={rows} rowsPerPage={10} emptyView="No risk found: every rule passes." />;
}

function TrailTable({ trail }) {
  if (trail.length === 0) return <Text>No decision recorded yet.</Text>;
  const head = { cells: [{ key: 'at', content: 'When' }, { key: 'event', content: 'Decision' }, { key: 'verdict', content: 'Verdict' }, { key: 'score', content: 'Score' }, { key: 'risks', content: 'Risks' }, { key: 'page', content: 'Record' }] };
  const rows = trail.map((t, index) => ({
    key: `${t.at}-${index}`,
    cells: [
      { key: 'at', content: t.at },
      { key: 'event', content: t.event === 'release' ? 'Version released' : 'Decision record published' },
      { key: 'verdict', content: <Verdict verdict={t.verdict} bold={false} /> },
      { key: 'score', content: `${t.score} / 100` },
      { key: 'risks', content: String(t.risks) },
      { key: 'page', content: t.pageUrl ? <Link href={t.pageUrl} openNewTab>Confluence</Link> : '' },
    ],
  }));
  return <DynamicTable head={head} rows={rows} />;
}

function VersionDetail({ detail, projectKey }) {
  const blockers = detail.findings.filter((f) => f.severity === 'blocker').length;
  return (
    <Stack space="space.200">
      <Box xcss={card}>
        <Stack space="space.150">
          <Inline space="space.200" alignBlock="center" spread="space-between">
            <Inline space="space.150" alignBlock="center">
              <Heading size="medium">{`Release ${detail.version.name}`}</Heading>
              <Verdict verdict={detail.verdict} />
            </Inline>
            <Heading size="large">{`${detail.score} / 100`}</Heading>
          </Inline>
          <ProgressBar value={detail.score / 100} appearance={detail.verdict === 'GO' ? 'success' : 'default'} ariaLabel={`Score ${detail.score} out of 100`} />
          <Text>{`${detail.stats.done} of ${detail.stats.issues} issues done, ${detail.stats.pointsDone} of ${detail.stats.pointsTotal} story points. GO needs zero blockers and a score of at least ${detail.threshold}. ${detail.rulesSource}.`}</Text>
          <Code>{detail.formula}</Code>
          {detail.reasons.map((r) => <Text key={r}>{r}</Text>)}
        </Stack>
      </Box>

      <SinceLastDecision comparison={detail.comparison} />

      <Tabs id="gate-tabs">
        <TabList>
          <Tab>{`Risks (${detail.findings.length}, ${blockers} blocking)`}</Tab>
          <Tab>{`Decision trail (${detail.trail.length})`}</Tab>
          <Tab>Act in Rovo</Tab>
        </TabList>
        <TabPanel>
          <Box paddingBlock="space.200"><RisksTable findings={detail.findings} /></Box>
        </TabPanel>
        <TabPanel>
          <Box paddingBlock="space.200"><TrailTable trail={detail.trail} /></Box>
        </TabPanel>
        <TabPanel>
          <Box paddingBlock="space.200">
            <Stack space="space.100">
              <Text>This page only reads. To change anything, open Rovo Chat, pick the Go/No-Go agent and ask. Every change waits for your confirmation.</Text>
              <Code>{`What if we move the blockers out of ${projectKey} ${detail.version.name}?`}</Code>
              <Code>{`Comment on the blockers of ${projectKey} ${detail.version.name}.`}</Code>
              <Code>{`What changed on ${projectKey} ${detail.version.name} since the last decision?`}</Code>
              <Code>{`Publish the decision record of ${projectKey} ${detail.version.name}.`}</Code>
              <Code>{`Release ${projectKey} ${detail.version.name}.`}</Code>
            </Stack>
          </Box>
        </TabPanel>
      </Tabs>
    </Stack>
  );
}

// ---------- the page ----------

const App = () => {
  const [overview, setOverview] = useState(null);
  const [selectedId, setSelectedId] = useState(null);
  const [detail, setDetail] = useState(null);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [refreshCount, setRefreshCount] = useState(0);

  // Load the overview, then the first open version (the next one to ship).
  useEffect(() => {
    setOverview(null);
    invoke('getOverview').then((result) => {
      setOverview(result);
      const first = result.ok && result.versions[0] ? result.versions[0].id : null;
      setSelectedId((current) => (current && result.ok && result.versions.some((v) => v.id === current) ? current : first));
    });
  }, [refreshCount]);

  // Load the detail each time another version is selected (or after a refresh).
  useEffect(() => {
    if (!selectedId) return;
    setLoadingDetail(true);
    invoke('getVersion', { versionId: selectedId }).then((result) => {
      setDetail(result);
      setLoadingDetail(false);
    });
  }, [selectedId, refreshCount]);

  if (!overview) {
    return <Inline space="space.100" alignBlock="center"><Spinner size="medium" /><Text>Reading the open versions from Jira...</Text></Inline>;
  }
  if (!overview.ok) {
    return <SectionMessage appearance="error" title="The release gate could not be computed"><Text>{overview.message}</Text></SectionMessage>;
  }
  if (overview.versions.length === 0) {
    return <EmptyState header="No open version" description="Create a version in this project and assign issues to it: the gate will assess it here." />;
  }

  const rules = overview.rules;
  return (
    <Stack space="space.300">
      <Inline spread="space-between" alignBlock="center">
        <Stack space="space.050">
          {/* Jira already shows the page title ("Release gate") above the app. */}
          <Text>{`Deterministic Go/No-Go for every open version of ${overview.project.name}. Computed from live Jira data, the same way the Rovo agent does.`}</Text>
        </Stack>
        <Inline space="space.100" alignBlock="center">
          <Lozenge appearance={rules.source.startsWith('Default') ? 'default' : 'inprogress'}>{rules.source.startsWith('Default') ? `Default rules, GO at ${rules.goThreshold}` : `Team rules, GO at ${rules.goThreshold}`}</Lozenge>
          <Button onClick={() => setRefreshCount((n) => n + 1)}>Refresh</Button>
        </Inline>
      </Inline>

      <OverviewTable rows={overview.versions} selectedId={selectedId} onOpen={setSelectedId} />
      {overview.hiddenVersions > 0 ? <Text>{`${overview.hiddenVersions} later version(s) not shown. Ask Go/No-Go in Rovo for any of them.`}</Text> : null}

      {loadingDetail || !detail ? (
        <Inline space="space.100" alignBlock="center"><Spinner size="medium" /><Text>Assessing the version...</Text></Inline>
      ) : detail.ok ? (
        <VersionDetail detail={detail} projectKey={overview.project.key} />
      ) : (
        <SectionMessage appearance="error" title="This version could not be assessed"><Text>{detail.message}</Text></SectionMessage>
      )}
    </Stack>
  );
};

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
