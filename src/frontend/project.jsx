// The Handoff project page: the ready queue, the team's decision log, and
// how to connect a coding agent over MCP.

import React, { useCallback, useEffect, useState } from 'react';
import ForgeReconciler, {
  Button,
  CodeBlock,
  DynamicTable,
  EmptyState,
  Heading,
  Inline,
  Link,
  List,
  ListItem,
  LoadingButton,
  SectionMessage,
  Spinner,
  Stack,
  Strong,
  Tab,
  TabList,
  TabPanel,
  Tabs,
  Text,
  useProductContext,
} from '@forge/react';
import { call, DecisionModal, GradeLozenge, StatusLozenge } from './shared.jsx';

function ReadyQueue({ projectKey }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [loadingSamples, setLoadingSamples] = useState(false);
  const [sampleNote, setSampleNote] = useState(null);
  const load = useCallback(async () => {
    try {
      setError(null);
      setData(await call('readyQueue', { projectKey, limit: 30 }));
    } catch (e) {
      setError(e.message);
    }
  }, [projectKey]);
  useEffect(() => {
    load();
  }, [load]);

  const loadSamples = async () => {
    setLoadingSamples(true);
    try {
      const res = await call('loadSamples', { projectKey });
      setSampleNote(
        res.created.length
          ? `Added ${res.created.length} sample issues (label handoff-sample) and ${res.decisions} sample decisions.`
          : `Sample issues are already here: ${res.alreadyLoaded.join(', ')}.${res.repaired ? ' Restored the sample link.' : ''}`,
      );
      await load();
    } catch (e) {
      setError(e.message);
    } finally {
      setLoadingSamples(false);
    }
  };

  if (error) return <SectionMessage appearance="error"><Text>{error}</Text></SectionMessage>;
  if (!data) return <Spinner label="Scoring open issues" />;
  const rows = [...data.ready, ...(data.needsWork || [])];
  const head = {
    cells: [
      { key: 'issue', content: 'Issue', isSortable: true },
      { key: 'summary', content: 'Summary' },
      { key: 'score', content: 'Score', isSortable: true },
      { key: 'grade', content: 'Status' },
      { key: 'next', content: 'What is missing' },
    ],
  };
  const tableRows = rows.map((r) => ({
    key: r.issueKey,
    cells: [
      { key: r.issueKey, content: r.url ? <Link href={r.url}>{r.issueKey}</Link> : r.issueKey },
      { key: 'summary', content: r.summary },
      { key: r.score, content: <Text><Strong>{r.score}</Strong></Text> },
      { key: 'grade', content: <GradeLozenge grade={r.grade} /> },
      { key: 'next', content: r.conflict ? 'Clashes with a team decision' : r.topGap || 'Nothing. Hand it to an agent.' },
    ],
  }));
  return (
    <Stack space="space.200">
      <Inline spread="space-between" alignBlock="center">
        <Text>
          <Strong>{data.ready.length}</Strong> ready for an agent, <Strong>{(data.needsWork || []).length}</Strong> need work. Open issues in To Do, best first.
        </Text>
        <Inline space="space.100">
          <LoadingButton spacing="compact" appearance="subtle" isLoading={loadingSamples} onClick={loadSamples}>
            Load sample issues
          </LoadingButton>
          <Button spacing="compact" onClick={load}>
            Refresh
          </Button>
        </Inline>
      </Inline>
      {sampleNote && (
        <SectionMessage appearance="information">
          <Text>{sampleNote}</Text>
        </SectionMessage>
      )}
      <DynamicTable
        caption="Ready queue"
        head={head}
        rows={tableRows}
        rowsPerPage={15}
        emptyView={<Text>No open issues in To Do.</Text>}
      />
    </Stack>
  );
}

function DecisionLog() {
  const [list, setList] = useState(null);
  const [error, setError] = useState(null);
  const [modal, setModal] = useState(null); // null | { supersedes?: id }
  const [busy, setBusy] = useState(null);
  const load = useCallback(async () => {
    try {
      setError(null);
      setList(await call('listDecisions'));
    } catch (e) {
      setError(e.message);
    }
  }, []);
  useEffect(() => {
    load();
  }, [load]);

  const act = async (id, name, payload) => {
    setBusy(id);
    try {
      await call(name, payload);
      await load();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(null);
    }
  };

  if (!list) return error ? <SectionMessage appearance="error"><Text>{error}</Text></SectionMessage> : <Spinner label="Loading decisions" />;

  const head = {
    cells: [
      { key: 'title', content: 'Decision', isSortable: true },
      { key: 'what', content: 'What we decided' },
      { key: 'status', content: 'Status' },
      { key: 'when', content: 'Decided', isSortable: true },
      { key: 'issues', content: 'Issues' },
      { key: 'actions', content: '' },
    ],
  };
  const rows = list.map((d) => ({
    key: d.id,
    cells: [
      { key: d.title, content: <Stack space="space.025"><Text><Strong>{d.title}</Strong></Text><Text size="small" color="color.text.subtle">{d.tags.join(', ')}</Text></Stack> },
      { key: 'what', content: <Stack space="space.025"><Text size="small">{d.decision}</Text>{d.rationale && <Text size="small" color="color.text.subtle">Why: {d.rationale}</Text>}</Stack> },
      { key: 'status', content: <StatusLozenge decision={d} /> },
      { key: d.decidedAt || '', content: <Text size="small">{[d.decidedAt, d.decidedBy].filter(Boolean).join(' · ')}</Text> },
      { key: 'issues', content: <Text size="small">{(d.linkedIssues || []).join(', ') || '–'}</Text> },
      {
        key: 'actions',
        content:
          d.status === 'superseded' ? (
            <LoadingButton spacing="compact" appearance="subtle" isLoading={busy === d.id} onClick={() => act(d.id, 'deleteDecision', { id: d.id })}>
              Delete
            </LoadingButton>
          ) : (
            <Inline space="space.050">
              <Button spacing="compact" onClick={() => setModal({ supersedes: d.id })}>
                Replace
              </Button>
              <LoadingButton spacing="compact" appearance="subtle" isLoading={busy === d.id} onClick={() => act(d.id, 'updateDecision', { id: d.id, patch: { status: d.status === 'revisit' ? 'active' : 'revisit' } })}>
                {d.status === 'revisit' ? 'Keep' : 'Revisit'}
              </LoadingButton>
            </Inline>
          ),
      },
    ],
  }));

  return (
    <Stack space="space.200">
      <Inline spread="space-between" alignBlock="center">
        <Text>Decisions your team has made, and why. Agents read these before they write code.</Text>
        <Button appearance="primary" onClick={() => setModal({})}>
          Record a decision
        </Button>
      </Inline>
      {error && <SectionMessage appearance="error"><Text>{error}</Text></SectionMessage>}
      {list.length === 0 ? (
        <EmptyState header="No decisions yet" description="Record the choices people keep asking about: libraries you ruled out, patterns you settled on, trade-offs you made." />
      ) : (
        <DynamicTable caption="Decision log" head={head} rows={rows} rowsPerPage={20} />
      )}
      <DecisionModal isOpen={!!modal} onClose={() => setModal(null)} onSaved={load} supersedes={modal && modal.supersedes} />
    </Stack>
  );
}

function ConnectAgent() {
  const [info, setInfo] = useState(null);
  useEffect(() => {
    call('appInfo').then(setInfo).catch(() => setInfo({}));
  }, []);
  if (!info) return <Spinner />;
  const url = info.appId ? `https://mcp.atlassian.com/forge/${info.appId}` : 'https://mcp.atlassian.com/forge/<app-id>';
  return (
    <Stack space="space.200">
      <Text>
        Handoff's tools are a Rovo MCP server. Any MCP client can use them, with the same Jira permissions as the person who connects.
      </Text>
      <Heading size="xsmall">1. Turn on external access (site admin, once)</Heading>
      <Text>Atlassian Administration, then Apps, Sites, your site, Connected apps. Open Handoff and switch on its tools.</Text>
      <Heading size="xsmall">2. Add the server to your agent</Heading>
      <Text>Claude Code:</Text>
      <CodeBlock language="bash" text={`claude mcp add --transport http handoff ${url}`} />
      <Text>Cursor, VS Code and other clients: add a remote MCP server with this URL. You will be asked to sign in to Atlassian and pick this site.</Text>
      <CodeBlock language="text" text={url} />
      <Heading size="xsmall">3. Give your agent the Handoff skill</Heading>
      <Text>The skill tells the agent when to call each tool: brief before coding, check decisions before choosing a library, post progress at each step.</Text>
      <List type="unordered">
        <ListItem>Claude Code: copy agent-skill/handoff into ~/.claude/skills/</ListItem>
        <ListItem>Other agents: paste agent-skill/handoff/SKILL.md into the agent's instructions</ListItem>
      </List>
      <Heading size="xsmall">Tools</Heading>
      <List type="unordered">
        <ListItem>list-ready-issues: what in this project an agent can pick up now</ListItem>
        <ListItem>get-issue-brief: goal, done-when, decisions to respect, open questions</ListItem>
        <ListItem>check-readiness: the score and the gaps, with questions for the reporter</ListItem>
        <ListItem>search-decisions: has the team already decided this?</ListItem>
        <ListItem>record-decision: save a choice so the next person or agent knows</ListItem>
        <ListItem>post-progress: comment on the issue when work starts, a PR opens, or it is done</ListItem>
      </List>
    </Stack>
  );
}

const App = () => {
  const context = useProductContext();
  const projectKey = context && context.extension && context.extension.project ? context.extension.project.key : null;
  if (!context) return <Spinner />;
  return (
    <Stack space="space.200">
      <Tabs id="handoff-tabs">
        <TabList>
          <Tab>Ready queue</Tab>
          <Tab>Decision log</Tab>
          <Tab>Connect an agent</Tab>
        </TabList>
        <TabPanel>
          <Stack space="space.200">{projectKey ? <ReadyQueue projectKey={projectKey} /> : <Text>Open this page from a project.</Text>}</Stack>
        </TabPanel>
        <TabPanel>
          <DecisionLog />
        </TabPanel>
        <TabPanel>
          <ConnectAgent />
        </TabPanel>
      </Tabs>
    </Stack>
  );
};

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
