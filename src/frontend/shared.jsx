// Pieces shared by the issue panel and the project page.

import React, { useState } from 'react';
import {
  Button,
  Form,
  FormFooter,
  FormSection,
  Label,
  Lozenge,
  Modal,
  ModalBody,
  ModalFooter,
  ModalHeader,
  ModalTitle,
  ModalTransition,
  RequiredAsterisk,
  HelperMessage,
  ErrorMessage,
  Stack,
  Text,
  TextArea,
  Textfield,
} from '@forge/react';
import { invoke } from '@forge/bridge';

// Call a resolver and unwrap { ok, data, error }.
export async function call(name, payload) {
  const res = await invoke(name, payload || {});
  if (!res || !res.ok) throw new Error((res && res.error) || 'Something went wrong.');
  return res.data;
}

export function GradeLozenge({ grade }) {
  const appearance = grade === 'Ready' ? 'success' : grade === 'Almost' ? 'moved' : 'removed';
  return (
    <Lozenge appearance={appearance} isBold>
      {grade}
    </Lozenge>
  );
}

export function StatusLozenge({ decision }) {
  if (decision.status === 'superseded') return <Lozenge>Superseded</Lozenge>;
  if (decision.dueForReview || decision.status === 'revisit') return <Lozenge appearance="moved">Revisit</Lozenge>;
  return <Lozenge appearance="success">Active</Lozenge>;
}

// "Record a decision" form in a modal. `onSaved(decision)` runs after saving.
export function DecisionModal({ isOpen, onClose, onSaved, linkToIssue = false, issueKey = null, supersedes = null }) {
  const [title, setTitle] = useState('');
  const [decision, setDecision] = useState('');
  const [rationale, setRationale] = useState('');
  const [tags, setTags] = useState('');
  const [revisitBy, setRevisitBy] = useState('');
  const [error, setError] = useState(null);
  const [saving, setSaving] = useState(false);

  const reset = () => {
    setTitle('');
    setDecision('');
    setRationale('');
    setTags('');
    setRevisitBy('');
    setError(null);
  };

  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      const saved = await call('recordDecision', { title, decision, rationale, tags, revisitBy: revisitBy || null, linkToIssue, issueKey, supersedes });
      reset();
      onSaved && onSaved(saved);
      onClose();
    } catch (e) {
      setError(e.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <ModalTransition>
      {isOpen && (
        <Modal onClose={onClose}>
          <Form onSubmit={save}>
            <ModalHeader>
              <ModalTitle>{supersedes ? 'Replace a decision' : 'Record a decision'}</ModalTitle>
            </ModalHeader>
            <ModalBody>
              <FormSection>
                <Stack space="space.150">
                  <Stack space="space.050">
                    <Label labelFor="d-title">
                      Title
                      <RequiredAsterisk />
                    </Label>
                    <Textfield id="d-title" name="title" value={title} placeholder="No Redux for client state" onChange={(e) => setTitle(e.target.value)} />
                  </Stack>
                  <Stack space="space.050">
                    <Label labelFor="d-decision">
                      What we decided
                      <RequiredAsterisk />
                    </Label>
                    <TextArea id="d-decision" name="decision" value={decision} placeholder="Use React context and the useStore hook for new client state." onChange={(e) => setDecision(e.target.value)} />
                    <HelperMessage>Write "do not use X" or "instead of X" when ruling something out. Handoff will flag work that mentions X.</HelperMessage>
                  </Stack>
                  <Stack space="space.050">
                    <Label labelFor="d-why">Why</Label>
                    <TextArea id="d-why" name="rationale" value={rationale} onChange={(e) => setRationale(e.target.value)} />
                  </Stack>
                  <Stack space="space.050">
                    <Label labelFor="d-tags">Tags</Label>
                    <Textfield id="d-tags" name="tags" value={tags} placeholder="frontend, state" onChange={(e) => setTags(e.target.value)} />
                  </Stack>
                  <Stack space="space.050">
                    <Label labelFor="d-revisit">Revisit by (optional)</Label>
                    <Textfield id="d-revisit" name="revisitBy" value={revisitBy} placeholder="2027-06-01" onChange={(e) => setRevisitBy(e.target.value)} />
                  </Stack>
                  {linkToIssue && issueKey && <Text>It will be linked to {issueKey}.</Text>}
                  {error && <ErrorMessage>{error}</ErrorMessage>}
                </Stack>
              </FormSection>
            </ModalBody>
            <ModalFooter>
              <FormFooter>
                <Button appearance="subtle" onClick={onClose}>
                  Cancel
                </Button>
                <Button appearance="primary" type="submit" isDisabled={saving}>
                  {saving ? 'Saving…' : 'Save decision'}
                </Button>
              </FormFooter>
            </ModalFooter>
          </Form>
        </Modal>
      )}
    </ModalTransition>
  );
}

export const FIX_LABELS = {
  'add-ac-template': 'Add template',
  'add-bug-template': 'Add template',
  'add-scope-template': 'Add template',
  'ask-reporter': 'Ask reporter',
  'assign-to-me': 'Assign to me',
  'review-decisions': null, // handled by the decisions section below
};
