UI/UX Design Rules --- Messenger-Style Chat Web App
Purpose: guide Codex to build and maintain a polished chat application
based on the supplied Messenger screenshot. Use the screenshot as a
visual reference for layout, density, alignment, and interaction
patterns---not as a pixel-perfect copy of Messenger branding or
proprietary assets.

1. Design Intent
Build a practical, desktop-first messaging workspace that feels
familiar, responsive, and actively used. The interface should prioritize
conversation navigation, readable message history, and a composer that
is always easy to reach.

The target visual character is: - Dark, neutral, low-glare surfaces. -
Compact navigation and information-dense conversation list. - A large,
uncluttered conversation canvas. - Clear separation between incoming and
outgoing messages. - Blue or purple accents used deliberately for
actions and sent messages. - Familiar, subtle hover actions rather than
permanently visible controls everywhere.

Do not turn this into a generic SaaS dashboard, a landing page, or a
collection of floating cards.
2. Screenshot Analysis and Layout
The reference screenshot is approximately 1650 × 925 pixels and shows
three main regions:
1. Left navigation rail --- a narrow, full-height strip with
   vertically stacked destination icons and profile/utility controls
   near the bottom.
2. Conversation sidebar --- a fixed-width panel containing the
   title, top-level actions, search field, and scrollable conversation
   rows.
3. Active conversation panel --- the largest region, containing a
   fixed header, independently scrollable message history, and a bottom
   composer.
Desktop proportions
Use these as starting points, not hard-coded screenshot coordinates:
- Navigation rail: about 84--92 px including its surrounding spacing.
- Conversation sidebar: about 480--510 px at a 1650 px viewport.
- Gap between major regions: about 20--24 px.
- Main conversation panel: fill the remaining horizontal space.
- Outer vertical and horizontal margins: about 20--24 px.
- Major panel corner radius: about 16--20 px.
- Header height: about 88--92 px.
- Composer area: about 68--80 px, plus comfortable padding.
Implement the overall shell with CSS Grid or Flexbox. Avoid absolute
positioning for major regions. Use min-width: 0 and min-height: 0 on
nested flex/grid children so scroll regions work correctly.

Example layout concept:
.chat-app {
  display: grid;
  grid-template-columns: 64px minmax(340px, 492px) minmax(0, 1fr);
  gap: 22px;
  height: 100dvh;
  padding: 22px;
  box-sizing: border-box;
}

.conversation-sidebar,
.chat-panel {
  min-width: 0;
  min-height: 0;
  overflow: hidden;
  border-radius: 18px;
}
Adapt the exact dimensions to the existing codebase and available
viewport. Do not copy these values blindly if they break the current
layout.
3. Color and Surface System
Use a restrained dark palette close to the screenshot. Centralize colors
as design tokens rather than scattering hex values across stylesheets.

Suggested starting tokens:
:root {
  --app-bg: #181818;
  --panel-bg: #202020;
  --panel-raised: #292929;
  --input-bg: #383838;
  --text-primary: #e4e6eb;
  --text-secondary: #a8adb4;
  --text-muted: #7f858d;
  --border-subtle: #303030;
  --conversation-active: #252f3d;
  --message-incoming: #444444;
  --message-outgoing: #0866ff;
  --accent-primary: #0866ff;
  --accent-secondary: #a900f5;
  --focus-ring: #7db5ff;
}
Rules: - Keep the page background darker than the main panels, with only
a subtle difference. - Use a slightly lighter surface for search fields
and incoming message bubbles. - Use the active conversation background
to indicate selection, not a thick border or large glow. - Choose one
primary action accent for the product. If blue and purple are both
retained to match the screenshot, assign each a clear role and do not
use them randomly. - Avoid gradients, glassmorphism, neon glow,
decorative blur, and strong drop shadows. - Use borders only where they
clarify boundaries or focus. - Check contrast for secondary text,
timestamps, and icons; dark mode must remain readable.
4. Navigation Rail
- Keep the rail narrow and full-height.
- Stack primary destinations vertically with consistent spacing and
  alignment.
- Use the project's existing icon library where possible; do not use
  emoji as UI icons.
- Indicate the active destination with a filled or elevated neutral
  surface and a clear icon state.
- Put account/avatar and secondary utility actions near the bottom
  when appropriate.
- Provide tooltips and accessible names for icon-only controls.
- Make click targets comfortably usable even when the visible icon is
  small.
- Do not display destinations that have no working route or behavior.
5. Conversation Sidebar
Header
- Place the conversation title at the upper left.
- Align creation and other real actions to the right of the title.
- Keep icon buttons circular or softly rounded, consistent in size,
  and visually quieter than the title.
- Avoid excessive title size; it should be prominent but not overpower
  the conversation list.
Search field
- Place the search field below the header with clear separation.
- Use a rounded, medium-contrast input surface and a search icon.
- Keep placeholder text readable but secondary.
- Implement real search behavior, including empty and no-results
  states.
- Prevent the field from shrinking or overflowing at narrower widths.
Conversation rows
Each row may contain: - Avatar. - Display name. - Last-message
preview. - Relative timestamp. - Unread marker or count, if supported. -
Context menu or row actions when relevant.

Rules: - Use a consistent row height and avatar dimensions,
approximately 64--80 px for the dense desktop style in the screenshot. -
Keep avatar, name, and preview aligned on a shared vertical rhythm. -
Truncate long names and previews with ellipses instead of allowing them
to collide with timestamps or actions. - Use semibold text for the
contact name and muted text for the preview. - Highlight the active row
with a single subtle tinted background and rounded corners. - Do not
render every conversation as an independent card. - Show secondary
actions on hover for pointer devices, but make them accessible by
keyboard and touch. - Preserve the list's scroll position when changing
conversations or receiving messages. - Keep the conversation list's
scroll container independent from the rest of the page.
6. Active Conversation Header
- Keep the header at the top of the chat panel and outside the
  message-history scroll container.
- Show the avatar, display name, and presence/last-active text on the
  left.
- Align call, video, and information actions to the right when those
  features are supported.
- Use a consistent icon-button hit area, spacing, and hover
  background.
- Keep activity text visually secondary and do not invent online or
  last-seen information.
- On narrow screens, move lower-priority actions into an overflow menu
  instead of allowing them to overlap the contact name.
7. Message History
The history is the primary workspace. It should be visually spacious
without wasting large amounts of space on decoration.
- Make the message history independently scrollable between the fixed
  header and composer.
- Keep the panel background neutral and consistent.
- Align incoming messages to the left and outgoing messages to the
  right.
- Keep message widths content-driven, with a sensible maximum width;
  do not stretch short messages across the panel.
- Use distinct but restrained bubble colors: neutral dark gray for
  incoming and the chosen accent for outgoing.
- Use white or near-white text inside outgoing bubbles and readable
  text inside incoming bubbles.
- Group consecutive messages from the same sender where appropriate.
- Reduce vertical gaps within a group and increase them between
  different sender groups.
- Use bubble corner variations only if they improve group recognition;
  avoid overly complex shapes.
- Place timestamps and delivery information subtly near the relevant
  group, not on every message without reason.
- Support multiline text, URLs, long words, code, and Vietnamese
  Unicode without overflow.
- Keep image attachments proportional and constrain them to the
  available message width.
- Provide loading, failed attachment, and retry states when
  applicable.
- Do not force-scroll to the bottom when a user is reading older
  messages. If new messages arrive while the user is away from the
  bottom, show a "Tin nhắn mới" or jump-to-latest affordance.
- When the user is already near the bottom, keep new messages visible.
- Preserve scroll position when older messages are loaded.
Hover actions
For desktop pointer interactions, show message actions---such as more
options, reply, and reaction---near the hovered message or group. These
controls should: - Appear without moving the message or changing the
layout. - Use subdued neutral icons and backgrounds. - Stay clear of
adjacent messages and the viewport edge. - Have tooltips, accessible
labels, and keyboard-accessible equivalents. - Not remain permanently
visible on every message. - Work on touch screens through an explicit
menu or equivalent interaction.
8. Message Composer
- Anchor the composer to the bottom of the chat panel, outside the
  scrolling history.
- Use a flexible input surface with a rounded shape similar to the
  screenshot.
- Place supported attachment, microphone, GIF, sticker, emoji, and
  send actions around the input.
- Keep action icons consistent in size, spacing, and visual weight.
- Use the primary accent for important actions, not every icon
  indiscriminately.
- The input should expand for multiline text up to a reasonable
  maximum height, then scroll internally.
- Support Enter to send and Shift+Enter for a newline if that matches
  the product's established behavior.
- Keep the composer visible when the mobile keyboard opens and account
  for safe-area insets.
- Ensure the final message is not obscured behind the composer.
- Provide disabled, sending, upload-progress, and error states where
  applicable.
- Use a real accessible label; placeholder text alone is not
  sufficient.
9. Scrollbars and Overflow
- The conversation list and message history must scroll independently.
- Avoid document-level horizontal scrolling on desktop.
- Keep scrollbars usable and visually subtle; do not hide them if that
  makes scrolling undiscoverable.
- Ensure long conversation names, previews, URLs, and message content
  do not push the layout wider.
- Keep header and composer dimensions stable when the message list
  grows.
- Test with enough messages to confirm the scrollbar and bottom
  anchoring work correctly.
10. Responsive Behavior
Desktop
- Show the navigation rail, conversation sidebar, and active
  conversation together.
- Preserve the screenshot's overall proportions while allowing the
  main chat to expand.
Tablet
- Reduce the sidebar width and gaps.
- Keep message content readable and message actions reachable.
- Move less important header actions into a menu when necessary.
Mobile
- Show either the conversation list or the active conversation as the
  primary view.
- Add a clear back control to return to the conversation list.
- Hide the desktop navigation rail or adapt it to a mobile navigation
  pattern.
- Prevent the composer from being covered by the software keyboard.
- Ensure attachment and message actions have touch-friendly hit areas.
- Do not simply compress all three desktop columns onto a small
  screen.
11. Interaction and Accessibility
- Every visible control must perform its advertised action.
- Include hover, focus-visible, active, disabled, and loading states
  where relevant.
- Use semantic buttons and inputs, meaningful accessible names, and
  visible keyboard focus.
- Do not use color alone to indicate unread, selected, sent, failed,
  or online states.
- Keep animations short and avoid motion that interferes with typing,
  scrolling, or switching chats.
- Respect reduced-motion preferences.
- Confirm destructive actions where appropriate and provide feedback
  after actions.
- Do not show fake online status, fake delivery receipts, fake unread
  counts, or controls for unimplemented features.
12. Loading, Empty, and Error States
Design deliberate states for: - No conversations. - No search results. -
No selected conversation. - Empty conversation history. - Loading
conversation history. - Loading older messages. - Sending and failed
messages. - Offline and reconnecting states. - Attachment upload
progress and failures. - Authentication or permission errors.

Use concise, contextual copy and a recovery action when possible. Avoid
generic dashboard illustrations and decorative placeholder cards.
13. Engineering Constraints
- Inspect the existing codebase before modifying it.
- Preserve the current framework, routing, authentication, backend,
  database, message persistence, and realtime behavior.
- Read the installed Next.js documentation in
  node_modules/next/dist/docs/ before making framework-specific
  changes, because the installed version may differ from prior
  conventions.
- Reuse existing components, styles, tokens, and dependencies where
  reasonable.
- Keep design tokens centralized.
- Do not replace real data with mock data.
- Do not introduce new dependencies or rewrite large parts of the app
  without a clear need.
- Clean up WebSocket subscriptions and event listeners correctly.
- Handle reconnects and duplicate realtime events safely.
- Keep secrets and private message content out of client-visible
  configuration and logs.
- Enforce conversation membership and message permissions on the
  server.
14. Visual QA and Definition of Done
Before finishing a UI task:
1. Inspect the current app and identify the largest visual or usability
   issues.
2. Compare the rendered page with the supplied screenshot's layout and
   hierarchy.
3. Test a desktop viewport around 1650 × 925 and at least one narrower
   desktop width.
4. Test tablet and mobile layouts.
5. Verify independent scrolling of the sidebar and message history.
6. Verify the header and composer remain in place while history
   scrolls.
7. Test long messages, images, empty states, message hover actions, and
   send failures where supported.
8. Check keyboard focus, accessible labels, and text contrast.
9. Run the available lint, type-check, tests, and build commands.
10. Use the browser or Playwright to inspect the actual rendered
    interface when available.
11. Fix observed issues; do not claim visual verification unless it was
    actually performed.
12. Summarize changed files, tests executed, and remaining limitations.
The result should resemble a cohesive, polished messaging application
with the screenshot's familiar three-region layout, not a generic
AI-generated template. Do not redesign unrelated pages or add product
features unless explicitly requested.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
