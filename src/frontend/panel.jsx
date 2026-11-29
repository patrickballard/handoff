// The Handoff issue panel: readiness score, one-click fixes, the decisions
// that apply, and the brief a coding agent will receive.

import React, { useCallback, useEffect, useState } from 'react';
import ForgeReconciler, {
  Box,
  Button,
  CodeBlock,
  Heading,
  Inline,
  LoadingButton,
  ProgressBar,
  SectionMessage,
  Spinner,
  Stack,
  Strong,
  Text,
  useProductContext,
} from '@forge/react';
import { rovo } from '@forge/bridge';
import { call, DecisionModal, FIX_LABELS, GradeLozenge, StatusLozenge } from './shared.jsx';

const App = () => {
  const context = useProductContext();
  const issueKey = context && context.extension && context.extension.issue ? context.extension.issue.key : null;
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(null); // which button is working
  const [showBrief, setShowBrief] = useState(false);
  const [modalOpen, setModalOpen] = useState(false);
  const [notice, setNotice] = useState(null);

  const load = useCallback(async () => {
    try {
      setError(null);
      setData(await call('panelData', { issueKey }));
    } catch (e) {
      setError(e.message);
    }
  }, [issueKey]);

  useEffect(() => {
    if (issueKey) load();
  }, [issueKey, load]);

  const run = async (id, name, payload, message) => {
    setBusy(id);
    setNotice(null);
    try {
      await call(name, { issueKey, ...payload });
      if (message) setNotice(message);
      await load();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(null);
    }
  };

  const askRovo = async () => {
    try {
      await rovo.open({
        type: 'forge',
        agentKey: 'handoff-brief-writer',
        agentName: 'Brief Writer',
        prompt: `Make ${issueKey} agent-ready. Check its readiness, find the team decisions that apply, and draft what is missing.`,
      });
    } catch (e) {
      setError('Rovo chat is not available on this site.');
    }
  };

  if (!issueKey) return <Text>Open an issue to see its Handoff check.</Text>;
  if (error && !data) {
    return (
      <SectionMessage appearance="error" title="Handoff could not load">
        <Text>{error}</Text>
      </SectionMessage>
    );
  }
  if (!data) return <Spinner label="Checking this issue" />;

  const { readiness, linked, suggested, conflicts, noDecisionsConfirmed, brief } = data;
  const gaps = readiness.checks.filter((c) => !c.pass);
  const passed = readiness.checks.filter((c) => c.pass);

  return (
    <Stack space="space.200">
      {/* Score */}
      <Stack space="space.075">
        <Inline space="space.100" alignBlock="center">
          <GradeLozenge grade={readiness.grade} />
          <Text>
            <Strong>{readiness.score}</Strong>/100 agent-ready
          </Text>
        </Inline>
        <ProgressBar value={readiness.score / 100} appearance={readiness.grade === 'Ready' ? 'success' : 'default'} ariaLabel="Readiness score" />
      </Stack>

      {notice && (
        <SectionMessage appearance="success">
          <Text>{notice}</Text>
        </SectionMessage>
      )}
      {error && (
        <SectionMessage appearance="error">
          <Text>{error}</Text>
        </SectionMessage>
      )}

      {conflicts.length > 0 && (
        <SectionMessage appearance="error" title="Clashes with a team decision">
          <Stack space="space.050">
            {conflicts.map((c) => (
              <Text key={c.decisionId}>{c.message}</Text>
            ))}
          </Stack>
        </SectionMessage>
      )}

      {readiness.unfilledTemplate && (
        <SectionMessage appearance="warning">
          <Text>The description still has template lines marked (replace). They do not count until they are filled in.</Text>
        </SectionMessage>
      )}

      {/* Gaps with fixes */}
      {gaps.length > 0 && (
        <Stack space="space.100">
          <Inline spread="space-between" alignBlock="center">
            <Heading size="xsmall">What an agent would still have to guess</Heading>
            {gaps.some((g) => g.fix === 'ask-reporter' || g.id === 'acceptance' || g.id === 'repro') && (
              <LoadingButton spacing="compact" isLoading={busy === 'ask'} onClick={() => run('ask', 'applyFix', { fix: 'ask-reporter' }, 'Questions posted to the reporter as a comment.')}>
                Ask reporter
              </LoadingButton>
            )}
          </Inline>
          {gaps.map((g) => (
            <Inline key={g.id} spread="space-between" alignBlock="start" space="space.100">
              <Stack space="space.025" grow="fill">
                <Text>
                  <Strong>{g.label}</Strong>
                </Text>
                <Text size="small" color="color.text.subtle">
                  {g.hint}
                </Text>
              </Stack>
              {g.fix && g.fix !== 'ask-reporter' && FIX_LABELS[g.fix] && (
                <LoadingButton spacing="compact" isLoading={busy === g.id} onClick={() => run(g.id, 'applyFix', { fix: g.fix }, g.fix === 'ask-reporter' ? 'Questions posted as a comment.' : 'Done.')}>
                  {FIX_LABELS[g.fix]}
                </LoadingButton>
              )}
            </Inline>
          ))}
        </Stack>
      )}
      {passed.length > 0 && (
        <Text size="small" color="color.text.subtle">
          Passed: {passed.map((p) => p.label.toLowerCase()).join(', ')}.
        </Text>
      )}

      {/* Decisions */}
      <Stack space="space.100">
        <Heading size="xsmall">Team decisions</Heading>
        {linked.length === 0 && suggested.length === 0 && <Text color="color.text.subtle">No recorded decisions look related.</Text>}
        {linked.map((d) => (
          <Box key={d.id} padding="space.100" backgroundColor="color.background.neutral.subtle">
            <Inline spread="space-between" alignBlock="start" space="space.100">
              <Stack space="space.025" grow="fill">
                <Inline space="space.075" alignBlock="center">
                  <Text>
                    <Strong>{d.title}</Strong>
                  </Text>
                  <StatusLozenge decision={d} />
                </Inline>
                <Text size="small">{d.decision}</Text>
              </Stack>
              <LoadingButton spacing="compact" appearance="subtle" isLoading={busy === `u-${d.id}`} onClick={() => run(`u-${d.id}`, 'unlinkDecision', { decisionId: d.id })}>
                Unlink
              </LoadingButton>
            </Inline>
          </Box>
        ))}
        {suggested.length > 0 && <Text size="small" color="color.text.subtle">Might apply:</Text>}
        {suggested.map((d) => (
          <Inline key={d.id} spread="space-between" alignBlock="start" space="space.100">
            <Stack space="space.025" grow="fill">
              <Text>
                <Strong>{d.title}</Strong>
              </Text>
              <Text size="small">{d.decision}</Text>
            </Stack>
            <LoadingButton spacing="compact" isLoading={busy === `l-${d.id}`} onClick={() => run(`l-${d.id}`, 'linkDecision', { decisionId: d.id })}>
              Link
            </LoadingButton>
          </Inline>
        ))}
        <Inline space="space.100">
          <Button spacing="compact" onClick={() => setModalOpen(true)}>
            Record a decision
          </Button>
          {linked.length === 0 && (
            <LoadingButton
              spacing="compact"
              appearance="subtle"
              isLoading={busy === 'none'}
              onClick={() => run('none', 'confirmNoDecisions', { value: !noDecisionsConfirmed })}
            >
              {noDecisionsConfirmed ? 'Undo "none apply"' : 'None apply'}
            </LoadingButton>
          )}
        </Inline>
      </Stack>

      {/* Brief */}
      <Stack space="space.100">
        <Heading size="xsmall">Agent brief</Heading>
        <Text size="small" color="color.text.subtle">
          What Claude Code, Cursor or Rovo get when they call get-issue-brief for {issueKey}.
        </Text>
        <Inline space="space.100">
          <Button spacing="compact" onClick={() => setShowBrief(!showBrief)}>
            {showBrief ? 'Hide brief' : 'Show brief'}
          </Button>
          <Button spacing="compact" appearance="primary" onClick={askRovo}>
            Ask Brief Writer
          </Button>
        </Inline>
        {showBrief && <CodeBlock text={brief} language="markdown" shouldWrapLongLines />}
      </Stack>

      <DecisionModal isOpen={modalOpen} onClose={() => setModalOpen(false)} onSaved={() => load()} linkToIssue issueKey={issueKey} />
    </Stack>
  );
};

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
