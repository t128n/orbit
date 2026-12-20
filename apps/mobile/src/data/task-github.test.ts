import { ApiProblem } from '@orbit/api/problem'
import type { GithubLink } from '@orbit/api/generated/types.gen'
import { expect, test } from 'bun:test'

import {
  canCreateGithubIssue,
  canResolveGithubConflict,
  githubCreateIssueErrorMessage,
  githubLinkStatus,
  githubResolveErrorMessage,
  githubSourceLink,
  isGithubConflict,
  isGithubPullRequest,
  projectGithubConnected,
} from './task-github'

const problem = (code: string, status = 409) =>
  new ApiProblem({ type: 'about:blank', title: 'Error', status, code, detail: 'Server detail.', instance: '/', request_id: 'r1' })

const link = (fields: Partial<GithubLink> = {}): GithubLink => ({
  kind: 'issue',
  title: 'owner/repo#12',
  url: 'https://github.com/owner/repo/issues/12',
  state: 'active',
  source: true,
  origin: 'github',
  sync_conflict: false,
  sync_error: null,
  last_synced_at: null,
  ...fields,
})

test('the source link is the GitHub item of the task; mentioned PRs are not source links', () => {
  const pr = link({ kind: 'pull_request', title: 'owner/repo#3', url: 'https://github.com/owner/repo/pull/3', source: false })
  const issue = link()
  expect(githubSourceLink([pr, issue])).toEqual(issue)
  expect(githubSourceLink([pr])).toBeUndefined()
  expect(isGithubPullRequest(issue)).toBe(false)
  expect(isGithubPullRequest(pr)).toBe(true)
})

test('a project is connected when its GitHub settings include a repository', () => {
  expect(projectGithubConnected({ repository: 'owner/repo' })).toBe(true)
  expect(projectGithubConnected({ repository: null })).toBe(false)
  expect(projectGithubConnected({})).toBe(false)
  expect(projectGithubConnected(undefined)).toBe(false)
})

test('create issue is offered only when connected and the task has no source link', () => {
  const mentionedPr = link({ kind: 'pull_request', source: false, url: 'https://github.com/owner/repo/pull/3' })
  const sourcePr = link({ kind: 'pull_request', source: true, url: 'https://github.com/owner/repo/pull/3' })
  expect(canCreateGithubIssue([], true)).toBe(true)
  expect(canCreateGithubIssue([mentionedPr], true)).toBe(true)
  expect(canCreateGithubIssue([link()], true)).toBe(false)
  expect(canCreateGithubIssue([sourcePr], true)).toBe(false)
  expect(canCreateGithubIssue([], false)).toBe(false)
})

test('conflict is flagged by sync_conflict or the conflict state; only source issue links can resolve it', () => {
  expect(isGithubConflict(link({ sync_conflict: true }))).toBe(true)
  expect(isGithubConflict(link({ state: 'conflict' }))).toBe(true)
  expect(isGithubConflict(link())).toBe(false)
  expect(canResolveGithubConflict([link({ sync_conflict: true })])).toBe(true)
  expect(canResolveGithubConflict([link()])).toBe(false)
  expect(canResolveGithubConflict([link({ kind: 'pull_request', state: 'conflict' })])).toBe(false)
  expect(canResolveGithubConflict([link({ source: false, sync_conflict: true })])).toBe(false)
})

test('issue link status maps active, paused, conflict and error, with the server error detail', () => {
  expect(githubLinkStatus(link())).toEqual({ label: 'Synced with GitHub', detail: null, tone: 'active', conflict: false, readOnly: false })
  expect(githubLinkStatus(link({ state: 'paused' }))).toEqual({
    label: 'GitHub sync paused',
    detail: 'Sync is paused until the project connection matches this issue again.',
    tone: 'paused',
    conflict: false,
    readOnly: false,
  })
  expect(githubLinkStatus(link({ state: 'paused', sync_error: 'Missing write permission.' })).detail).toBe('Missing write permission.')
  expect(githubLinkStatus(link({ state: 'conflict' }))).toEqual({
    label: 'GitHub sync conflict',
    detail: 'GitHub changed this issue while the task was edited. Choose which version to keep.',
    tone: 'conflict',
    conflict: true,
    readOnly: false,
  })
  expect(githubLinkStatus(link({ sync_conflict: true, sync_error: 'Both sides changed.' }))).toMatchObject({
    label: 'GitHub sync conflict',
    detail: 'Both sides changed.',
    conflict: true,
  })
  expect(githubLinkStatus(link({ state: 'error' }))).toEqual({
    label: 'GitHub sync error',
    detail: 'GitHub could not sync this issue.',
    tone: 'error',
    conflict: false,
    readOnly: false,
  })
  expect(githubLinkStatus(link({ state: 'error', sync_error: 'Deleted on GitHub.' }))).toMatchObject({ label: 'GitHub sync error', detail: 'Deleted on GitHub.' })
  expect(githubLinkStatus(link({ sync_error: 'Permission changed.' }))).toMatchObject({ label: 'GitHub sync error', tone: 'error', detail: 'Permission changed.' })
})

test('pull-request links map pull states and stay read-only', () => {
  expect(githubLinkStatus(link({ kind: 'pull_request', state: 'open' }))).toEqual({ label: 'Open PR', detail: null, tone: 'pr', conflict: false, readOnly: true })
  expect(githubLinkStatus(link({ kind: 'pull_request', state: 'merged' }))).toMatchObject({ label: 'Merged PR', readOnly: true })
  expect(githubLinkStatus(link({ kind: 'pull_request', state: 'closed' }))).toMatchObject({ label: 'Closed PR', readOnly: true })
  expect(githubLinkStatus(link({ kind: 'pull_request', state: 'paused' }))).toMatchObject({ label: 'Paused PR', tone: 'paused', readOnly: true })
  expect(githubLinkStatus(link({ kind: 'pull_request', state: 'error', sync_error: 'Unauthorized.' }))).toMatchObject({
    label: 'GitHub sync error',
    tone: 'error',
    detail: 'Unauthorized.',
    readOnly: true,
  })
})

test('error messages speak the server codes and fall back to a safe sentence', () => {
  expect(githubCreateIssueErrorMessage(problem('github_not_connected'))).toBe('Connect this project to a GitHub repository before creating an issue.')
  expect(githubCreateIssueErrorMessage(problem('github_already_linked'))).toBe('This task is already linked to a GitHub issue.')
  expect(githubCreateIssueErrorMessage(problem('github_pr_linked'))).toBe('This task is linked to a GitHub pull request, which syncs from GitHub only.')
  expect(githubCreateIssueErrorMessage(problem('github_task_trashed'))).toBe('Restore this task before creating a GitHub issue.')
  expect(githubCreateIssueErrorMessage(problem('workspace_read_only', 402))).toBe('This workspace is read-only, so a GitHub issue cannot be created right now.')
  expect(githubCreateIssueErrorMessage(new Error('offline'))).toBe('Could not create the GitHub issue. Try again.')

  expect(githubResolveErrorMessage(problem('github_no_conflict'))).toBe('This task no longer has a GitHub sync conflict.')
  expect(githubResolveErrorMessage(problem('github_not_connected'))).toBe('Connect this project to a GitHub repository before resolving the conflict.')
  expect(githubResolveErrorMessage(problem('workspace_read_only', 402))).toBe('This workspace is read-only, so the conflict cannot be resolved right now.')
  expect(githubResolveErrorMessage(new Error('offline'))).toBe('Could not resolve the GitHub conflict. Try again.')
})
