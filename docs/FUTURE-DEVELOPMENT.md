# Future development

Propose each newly discovered idea to the owner and record their decision before implementing it.

## NETGEAR test batch, 30 November 2026

- VM browser input is slow. Measure click, typing and scroll delay from
  Chrome to the VM and back. Compare input prioritisation, acknowledged
  commands independent of screenshots and redundant frame reduction with
  an authenticated WebSocket relay. Evaluate WebRTC if screenshots still
  dominate latency. Preserve encryption, exclusive manual control,
  stale-target checks and outbound-only VM access.
  Two NETGEAR wheel gestures took 7.9 and 9.1 seconds before the batch
  and 8.7 and 8.8 seconds afterward. Shorter polling intervals did not
  show a meaningful improvement. The production event stream and London
  relay reduced six NETGEAR wheel samples to 0.83–1.86 seconds, with a
  1.16 second median. A course-outline toggle appeared in 1.44 seconds.
  The VM and viewer both used their persistent connections for the test.
- Reading-only guard: NETGEAR publishes lessons and assessments in the same
  module list. Prevent read mode from opening quiz routes, selecting
  assessment tabs or entering answers, even if a lesson is nearby.
- Tab refresh: a frozen Chromium renderer can stall Playwright attachment
  and leave Operations without a tab list. Fall back to the managed
  Chromium target inventory while retaining the exact target ID.
- Downloads: the NETGEAR guidebook reached the VM Downloads directory, but
  the viewer reported the action as unconfirmed. A navigation that starts
  a browser download should acknowledge the download starting.
- Browser restart: after updating the helper, an old connected tab snapshot
  can hide Start browser even when the online helper reports Chromium is
  offline. Use the current offline signal to offer browser recovery.

Production verification: the Start browser button recovered Chromium, the
tab refresh returned the signed-in NETGEAR course, and the guidebook action
reported that the download started. Reading-only assessment checks passed
in fixtures. The live test opened no quizzes or assessments.

## Shipped in helper/site 1.0.21 on 3 November 2026

## Course coverage checklist

- Decision: approved for the current combined release, 3 November 2026.
- Purpose: make incomplete reading easy to spot before starting an assessment.
- Show the topics Vitriol has visited, the sections from which it has collected
  material, and material or interactions that remain unchecked.
- Link coverage evidence to its course, topic and source capture. Keep visited,
  collected and verified coverage distinct; visiting a page does not prove every
  panel has been read or all information learned.
- Preserve progress across related pages and sessions. Treat changed material
  or uncertain coverage as needing review rather than silently complete.
- Implementation: source-linked topic inventory, visited and retained-material
  metadata shown in Normal mode. Collected means some retained material, never
  proof that all interactions were read or the topic was learned.

## Helper update progress

- Decision: approved for the current combined release, 3 November 2026.
- Show distinct Downloading, Installing and Reconnected phases, including a
  clear recoverable failure state if the helper does not return.
- Temporarily prevent starting new course work while the helper is being
  replaced; preserve the user's browser, goal and conversation.
- Implementation: persisted authenticated phase reports with requested/preparing,
  downloading, installing, reconnected and failed states. Older helpers show
  requested/waiting rather than fabricated phases. Migration 0011 is required.
