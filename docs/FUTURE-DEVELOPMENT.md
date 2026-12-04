# Future development

Propose each newly discovered idea to the owner and record their decision before implementing it.

## Extron monitoring, 4 December 2026

- Extron's Security, Design, and Deployment assessment session expired after
  question 5. On reopening the course, the assessment resumed at question 6,
  confirming that question 5 had been saved. The final result was 100% against
  an 80% pass mark. After Exit, My Training showed Networking Principles
  Complete, with all four lessons Complete.
- Recorder startup shows an animated indicator and asks the operator to wait
  for Recording. Finish recording appears when the helper confirms capture.
- The Task screen reports the helper's recorded interruption reason, with the
  job diagnosis as a fallback. The cause of the earlier interrupted independent
  run was not established.
- The first inventory on a restarted VM may contain only a blank tab. The
  focused Operations Task screen now checks subsequent helper inventory changes
  and refreshes the course list while idle.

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
- Lesson media: the Module 1 embed on NETGEAR Academy reports that the
  publisher disabled playback on other sites. The direct YouTube page
  requires sign-in in the VM, while the publisher transcript is available
  through the normal watch page in the desktop Chrome session. Collected
  the introduction and all nine module transcripts as study material.
- Assessment approval: the native confirmation dialog blocks the browser
  controller's normal page commands. Browser keyboard confirmation worked
  and Vitriol started the independent run. Use an in-page confirmation
  dialog so the scope and approval can be verified without leaving Operations.
- NETGEAR quiz pagination: Vitriol made a separate model request to press
  Next page after its own answer was already selected. Use the visible
  question and page counters to verify the same answered question and
  advance only to the next intermediate page.
  An active quiz page exposed 219 site controls surrounding the actual
  response form. Inspect the form directly during NETGEAR attempts.
- Assessment latency: the learner proposal route was running in Washington,
  D.C., while its database is in London. Run the proposal route in London
  to shorten its database round trips.
- NETGEAR quiz results: the review displays a Finished status and Grade
  row. Accept that rendered review as evidence of submission and score.
  A partial score without a published pass mark needs its own status.
- Mobile course browser: use a one-finger swipe to scroll the VM page in
  Operations or the full-screen view. The full-screen toolbar offers a
  keyboard button for typing into a field selected on the VM page.

Production verification: the Start browser button recovered Chromium, the
tab refresh returned the signed-in NETGEAR course, and the guidebook action
reported that the download started. Reading-only assessment checks passed
in fixtures. The live test opened no quizzes or assessments.

Assessment session checkpoint: Modules 1 and 2 show 100% in NETGEAR.
Vitriol independently answered and submitted Module 3, which NETGEAR
records as Finished with 91.67%. The run was stopped at the review after
submission and Operations was paused. Module 4 is the next quiz.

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
