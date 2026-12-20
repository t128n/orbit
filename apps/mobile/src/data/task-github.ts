/** Pure GitHub link state and error wording for the task screen. No React. */
import { ApiProblem } from '@orbit/api/problem'
import type { GithubLink } from '@orbit/api/generated/types.gen'

export type GithubResolution = 'orbit' | 'github'

export type GithubLinkTone = 'active' | 'paused' | 'conflict' | 'error' | 'pr'

export interface GithubLinkStatus {
  label: string
  /** Explanation under the badge; the server's `sync_error` when it has one. */
  detail: string | null
  tone: GithubLinkTone
  conflict: boolean
  /** Pull-request-linked tasks stay read-only; issue-linked tasks sync both ways. */
  readOnly: boolean
}

export const isGithubPullRequest = (link: Pick<GithubLink, 'kind'>): boolean => link.kind === 'pull_request'

/** The link that makes the task the GitHub issue or pull request (rather than a PR mentioned by an issue task). */
export const githubSourceLink = (links: readonly GithubLink[]): GithubLink | undefined => links.find((link) => link.source)

export const isGithubConflict = (link: Pick<GithubLink, 'state' | 'sync_conflict'>): boolean => link.sync_conflict || link.state === 'conflict'

/** Whether the project's GitHub settings name a connected repository. */
export const projectGithubConnected = (settings: { repository?: string | null } | null | undefined): boolean => Boolean(settings?.repository)

/** A GitHub issue can be created when the project is connected and the task has no GitHub source link yet. */
export const canCreateGithubIssue = (links: readonly GithubLink[], projectConnected: boolean): boolean => projectConnected && !links.some((link) => link.source)

/** The server only resolves conflicts on issue links that are the task's source. */
export const canResolveGithubConflict = (links: readonly GithubLink[]): boolean => links.some((link) => link.source && link.kind === 'issue' && isGithubConflict(link))

export function githubLinkStatus(link: Pick<GithubLink, 'kind' | 'state' | 'sync_conflict' | 'sync_error'>): GithubLinkStatus {
  const syncError = link.sync_error ?? null
  if (isGithubPullRequest(link)) {
    if (link.state === 'error' || (syncError && link.state !== 'paused')) {
      return { label: 'GitHub sync error', detail: syncError ?? 'GitHub could not sync this pull request.', tone: 'error', conflict: false, readOnly: true }
    }
    if (link.state === 'paused') {
      return { label: 'Paused PR', detail: syncError, tone: 'paused', conflict: false, readOnly: true }
    }
    if (link.state === 'merged') return { label: 'Merged PR', detail: syncError, tone: 'pr', conflict: false, readOnly: true }
    if (link.state === 'closed') return { label: 'Closed PR', detail: syncError, tone: 'pr', conflict: false, readOnly: true }
    return { label: 'Open PR', detail: syncError, tone: 'pr', conflict: false, readOnly: true }
  }
  if (isGithubConflict(link)) {
    return {
      label: 'GitHub sync conflict',
      detail: syncError ?? 'GitHub changed this issue while the task was edited. Choose which version to keep.',
      tone: 'conflict',
      conflict: true,
      readOnly: false,
    }
  }
  if (link.state === 'paused') {
    return {
      label: 'GitHub sync paused',
      detail: syncError ?? 'Sync is paused until the project connection matches this issue again.',
      tone: 'paused',
      conflict: false,
      readOnly: false,
    }
  }
  if (link.state === 'error' || syncError) {
    return { label: 'GitHub sync error', detail: syncError ?? 'GitHub could not sync this issue.', tone: 'error', conflict: false, readOnly: false }
  }
  return { label: 'Synced with GitHub', detail: null, tone: 'active', conflict: false, readOnly: false }
}

export function githubCreateIssueErrorMessage(error: unknown): string {
  if (error instanceof ApiProblem) {
    switch (error.code) {
      case 'github_not_connected':
        return 'Connect this project to a GitHub repository before creating an issue.'
      case 'github_already_linked':
        return 'This task is already linked to a GitHub issue.'
      case 'github_pr_linked':
        return 'This task is linked to a GitHub pull request, which syncs from GitHub only.'
      case 'github_task_trashed':
        return 'Restore this task before creating a GitHub issue.'
      case 'workspace_read_only':
        return 'This workspace is read-only, so a GitHub issue cannot be created right now.'
    }
  }
  return 'Could not create the GitHub issue. Try again.'
}

export function githubResolveErrorMessage(error: unknown): string {
  if (error instanceof ApiProblem) {
    switch (error.code) {
      case 'github_no_conflict':
        return 'This task no longer has a GitHub sync conflict.'
      case 'github_not_connected':
        return 'Connect this project to a GitHub repository before resolving the conflict.'
      case 'workspace_read_only':
        return 'This workspace is read-only, so the conflict cannot be resolved right now.'
    }
  }
  return 'Could not resolve the GitHub conflict. Try again.'
}
