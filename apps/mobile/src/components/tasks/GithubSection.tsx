/** The task page's GitHub links: sync status, conflict resolution, and the create-issue action. */
import { openURL } from 'expo-linking'
import { Pressable, View } from 'react-native'

import type { GithubLink } from '../../data/task-api'
import { githubLinkStatus, type GithubLinkStatus, type GithubResolution, isGithubPullRequest } from '../../data/task-github'
import { useTheme } from '../../theme'
import { Button, Icon, Text } from '../../ui'

const TONE_BOX: Record<GithubLinkStatus['tone'], string> = {
  active: 'border-border bg-input/30',
  paused: 'border-border bg-muted',
  conflict: 'border-destructive/30 bg-destructive/10',
  error: 'border-destructive/30 bg-destructive/10',
  pr: 'border-border bg-input/30',
}

const TONE_TEXT: Record<GithubLinkStatus['tone'], string> = {
  active: 'text-muted-foreground',
  paused: 'text-muted-foreground',
  conflict: 'text-destructive',
  error: 'text-destructive',
  pr: 'text-muted-foreground',
}

export function GithubSection({
  links,
  failed,
  onRetry,
  canCreateIssue,
  creatingIssue,
  onCreateIssue,
  resolving,
  onResolve,
}: {
  links: readonly GithubLink[]
  failed: boolean
  onRetry: () => void
  canCreateIssue: boolean
  creatingIssue: boolean
  onCreateIssue: () => void
  resolving: GithubResolution | null
  onResolve: (resolution: GithubResolution) => void
}) {
  const { colors } = useTheme()
  if (links.length === 0 && !canCreateIssue && !failed) return null
  const readOnly = links.some((link) => link.source && isGithubPullRequest(link))
  return (
    <View className="border-t border-border pt-3 gap-2">
      <View className="min-h-7 flex-row items-center gap-1.5">
        <Icon name="github" size={14} color={colors.mutedForeground} />
        <Text className="font-noto-semibold text-[12px] text-muted-foreground">GitHub</Text>
        {links.length > 0 ? <Text className="text-[12px] text-muted-foreground/60">{links.length}</Text> : null}
        <View className="flex-1" />
        {canCreateIssue ? (
          <Button
            label={creatingIssue ? 'Creating GitHub issue…' : 'Create GitHub issue'}
            variant="outline"
            size="sm"
            icon="github"
            loading={creatingIssue}
            disabled={creatingIssue}
            onPress={onCreateIssue}
          />
        ) : null}
      </View>
      {readOnly ? (
        <Text className="text-[12px] leading-[16px] text-muted-foreground">This task’s title and description are read-only while it is linked to a GitHub pull request.</Text>
      ) : null}
      {failed ? (
        <Pressable accessibilityRole="button" onPress={onRetry} className="self-start">
          <Text className="text-[12px] leading-[16px] text-destructive">Could not load the GitHub links. Tap to retry.</Text>
        </Pressable>
      ) : null}
      {links.map((link) => {
        const status = githubLinkStatus(link)
        const resolvable = link.source && link.kind === 'issue' && status.conflict
        return (
          <View key={`${link.kind}:${link.url}`} className="gap-1.5 rounded-lg border border-border px-3 py-2.5">
            <Pressable
              accessibilityRole="link"
              accessibilityLabel={`Open ${link.title} on GitHub`}
              onPress={() => void openURL(link.url)}
              className="min-w-0 flex-row items-center gap-2 active:opacity-70"
            >
              <Icon name="link2" size={14} color={colors.mutedForeground} />
              <Text numberOfLines={1} className="flex-1 font-noto-medium text-[13px] leading-[18px]">
                {link.title}
              </Text>
              <Icon name="arrowUpRightSquare" size={14} color={colors.mutedForeground} />
            </Pressable>
            <View className="flex-row flex-wrap items-center gap-1.5">
              <View className={`rounded-md border px-1.5 py-0.5 ${TONE_BOX[status.tone]}`}>
                <Text className={`font-noto-medium text-[11px] leading-[15px] ${TONE_TEXT[status.tone]}`}>{status.label}</Text>
              </View>
              {link.origin === 'orbit' ? <Text className="text-[11px] leading-[15px] text-muted-foreground/70">Created in Orbit</Text> : null}
            </View>
            {status.detail ? (
              <Text className={`text-[12px] leading-[16px] ${status.tone === 'conflict' || status.tone === 'error' ? 'text-destructive' : 'text-muted-foreground'}`}>{status.detail}</Text>
            ) : null}
            {resolvable ? (
              <View className="flex-row flex-wrap items-center gap-2 pt-0.5">
                <Button label="Keep Orbit version" variant="outline" size="sm" loading={resolving === 'orbit'} disabled={resolving !== null} onPress={() => onResolve('orbit')} />
                <Button label="Use GitHub version" variant="outline" size="sm" loading={resolving === 'github'} disabled={resolving !== null} onPress={() => onResolve('github')} />
              </View>
            ) : null}
          </View>
        )
      })}
    </View>
  )
}
