import type { UserProfile } from "@/types/chat";

type MentionCandidate = Pick<UserProfile, "id" | "display_name" | "username">;

function escapeRegExp(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function getCandidateMentionLabels(member: MentionCandidate): string[] {
  const labels: string[] = [];
  const displayName = member.display_name?.trim();
  if (displayName) labels.push(displayName);
  const username = member.username?.trim();
  if (username && username.toLowerCase() !== displayName?.toLowerCase()) {
    labels.push(username);
  }
  return labels;
}

/**
 * Matches `@DisplayName` or `@username` tokens against group conversation members.
 * Longer display names are matched before shorter prefixes so `@Nguyễn Văn A` matches cleanly.
 */
export function resolveMentionedUserIds(
  body: string,
  members: MentionCandidate[],
  excludeUserId?: string | null,
): string[] {
  if (!body || members.length === 0) return [];
  const entries: Array<{ label: string; userId: string }> = [];
  for (const member of members) {
    if (!member.id || member.id === excludeUserId) continue;
    for (const label of getCandidateMentionLabels(member)) {
      entries.push({ label, userId: member.id });
    }
  }
  if (entries.length === 0) return [];
  entries.sort((a, b) => b.label.length - a.label.length);

  const matchedUserIds = new Set<string>();
  const pattern = new RegExp(
    `(?:^|[\\s(\\[{\"'.,!?])@(${entries.map((entry) => escapeRegExp(entry.label)).join("|")})(?=$|[\\s.,!?:;\\)\\]}\"'\\n])`,
    "giu",
  );
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(body)) !== null) {
    const token = match[1]?.toLowerCase();
    if (!token) continue;
    const found = entries.find((entry) => entry.label.toLowerCase() === token);
    if (found) matchedUserIds.add(found.userId);
  }
  return [...matchedUserIds];
}

export function buildGroupMentionCandidates(members: UserProfile[]): string[] {
  const labels = new Set<string>();
  for (const member of members) {
    for (const label of getCandidateMentionLabels(member)) {
      labels.add(label);
    }
  }
  return [...labels].sort((a, b) => b.length - a.length);
}
