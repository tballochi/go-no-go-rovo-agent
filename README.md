# Go/No-Go

**A deterministic release gate for Product Owners, built on Rovo.**
15 Jira issues, 8 hidden risks, one verdict that Rovo explains and cannot bend. Then the agent acts, one confirmed step at a time.

![From NO-GO 20 to released, in Rovo Chat](docs/img/hero.png)

<sub>Real screenshots of Rovo Chat on our demo site. The project "Orbit Mobile" and all its data are fictional.</sub>

**▶ [Watch the 2-minute demo (2:15)](https://youtu.be/XZdOjJ4M7hk)** · [Devpost page](https://devpost.com/software/go-no-go) · Codegeist 2026, Apps for Software Teams

`Atlassian Forge` · `Rovo agent` · `10 actions` · `Jira project page (UI Kit)` · `memory between decisions` · `0 LLM calls from the app` · `0 app storage` · `0 external egress` · `53 tests` · `500-version synthetic benchmark`

---

## The Friday problem

It is Friday, 4 pm. Release 2.4 ships on Monday, and everyone waits for one word from the Product Owner: go, or no-go?

The answer is spread across the version's issues. A critical bug is still open: the payment screen crashes on Android 14. A breaking change has no migration notes. Some work was never estimated. Finding all of it means opening every issue, one by one. Then come the follow-ups: tell the owners, cut scope, mark the release, write it up.

The author is a Product Owner at one of the world's top container shipping companies. In that Product Owner team, that is **about half a day of work before every release** (the team's experience, not a measured study). And on Monday morning the decision is still hard to defend: "why did we ship with that bug open?"

A generic AI assistant does not fix this. Ask it twice and you can get two answers. A release gate cannot be an opinion.

## What Go/No-Go does

You ask in plain English in Rovo Chat:

> Where are we on release 2.4 of ORB, and what is blocking?

| | Before | With Go/No-Go |
|---|---|---|
| Find the risks | Open the 15 issues one by one | One question; answers in 8 to 11 s (measured) |
| Decide | A verdict that is really an opinion | A score with its arithmetic, every risk with its Jira key |
| Cut scope | Guess, then move issues by hand | Simulate first, then move them for real after a confirmation card |
| Tell the owners | Mention it in a meeting | One Jira comment per blocker: what blocks, how to clear it |
| Ship | Click Release and hope | The code re-checks live Jira data and **refuses** unless GO |
| Explain later | Notes written by hand | Release notes for stakeholders and for end users, and a decision page in Confluence |
| Remember | "What did we decide on Friday, and what moved since?" | Each decision keeps a snapshot; ask what changed, risk by risk |
| See it at a glance | Nobody opens a dashboard nobody built | A **Release gate** tab in every Jira project: all open versions, verdicts, risks, decision trail |

The score is computed by code, not by the model. Rovo understands the question and explains the result. It never computes, never invents an issue, a status or a number, and cannot release a NO-GO version, because the code refuses.

![What stays behind: a Jira comment on each blocker and a Confluence decision record](docs/img/trail.png)

## Principles

- **The code decides, the model explains.** Every rule is a pure function in [`src/scoring.js`](src/scoring.js). Same data, same score, whatever the order of the issues.
- **Every number shows its arithmetic.** `100 - 2x20 (Critical bug still open) - 1x20 (Breaking change without migration notes) - 1x8 (Issue not done) - 2x3 (Missing description) - 2x3 (Not estimated) = 20`.
- **Every risk cites its Jira key.** Nothing is summarised away.
- **Read-only by default.** Every write is a separate action behind Rovo's confirmation card, and Jira writes run as the user, so Jira refuses anything they could not do by hand.
- **The gate cannot be bypassed.** `releaseGuard()` re-reads the version at the moment of release and refuses unless the verdict is GO.

## For judges

| Time | Path |
|---|---|
| 1 minute | Watch the video, or look at the image at the top: the full path from NO-GO 20 to released. |
| 5 minutes | Install, seed the fictional data, ask the conversation starters. |
| 15 minutes | Walk the full release (descope, comment, refused, fix, GO 88, release, publish), then ask what changed since the decision and open the Release gate tab. Read `src/scoring.js` and `src/plans.js`, run `npm test` and `npm run bench`. |

### Install and test (5 minutes)

1. Install the app on your Atlassian site with the installation link from the Devpost page (site admin needed). The site needs Rovo, for example a Forge demo site. Keep both **Jira** and **Confluence** ticked. Check afterwards that both are listed under your site's apps: in our test, the first pass installed Jira only, and opening the link a second time added Confluence. Without Confluence, everything works except publishing, and the agent says so.
2. Create the fictional demo data. Open your Jira site in the browser, open the DevTools console, paste the content of [`demo/seed-in-browser.js`](demo/seed-in-browser.js) and press Enter. It creates a project `ORB` ("Orbit Mobile (fictional demo data)") with two versions:
   - `2.4.0`: 15 issues with 8 planted risks.
   - `2.5.0`: 10 clean, shipped issues.
   It uses your logged-in session, needs Jira admin rights, and refuses to run twice on the same project.
3. Open Rovo Chat, pick the agent **Go/No-Go**, and try:
   - `Where are we on release 2.4 of ORB, and what is blocking?` Expected: **NO-GO, score 20/100**, blockers ORB-1, ORB-2, ORB-3.
   - `Can we ship 2.5.0 of ORB?` Expected: **GO, score 100/100**.
   - `Write the release notes for ORB 2.4.0` Expected: a NO-GO warning, then the notes by theme with every Jira key.
   - `Write the release notes of ORB 2.4.0 for our end users` Expected: "What's new" in plain English, no Jira key; the breaking changes and unshipped issues are listed for the PO only, with their reason.
   - `What if we move ORB-2 and ORB-5 out of 2.4?` Expected: simulation **20 -> 48**, nothing changed in Jira.
4. Prove it is not hard-coded: move **ORB-1** to Done in Jira, then ask again. Expected: **score 40/100**, ORB-1 no longer listed.
5. Act, from NO-GO to released. Each step shows a Rovo confirmation card first:
   - `Move ORB-2 and ORB-5 out of 2.4 for real` Expected: both issues leave the version, live score **48**.
   - `Comment on the blockers of ORB 2.4.0` Expected: one comment on ORB-1 and one on ORB-3, each naming the rule and the fix.
   - `Release ORB 2.4.0` Expected: **refused**, still NO-GO. Nothing changes in Jira.
   - In Jira, move ORB-1 to Done and add a "Migration" heading to the description of ORB-3. Ask again. Expected: **GO, score 88/100**.
   - `Release ORB 2.4.0` Expected: version 2.4.0 marked released today.
6. Tune the gate to your team: ask `Show the gate rules of ORB`, then `For ORB, treat the label api-break as a breaking change and set the GO threshold to 90, and show me 2.4`. Rovo shows a confirmation card; the answer shows the verdict of 2.4 before and after. Then try `Switch off the critical bug rule for ORB`. Expected: **refused**, blockers always block. Reset with `Reset the gate rules of ORB`.
7. Publish the decision: create any Confluence space you can edit (for example key `ORBREL`), then ask `Publish the decision record for ORB 2.4 in space ORBREL`. Rovo shows a confirmation card; after you confirm, the agent returns a link to the new page: verdict badge, score arithmetic, risks linked to Jira, release notes.
8. Memory between decisions: after publishing, fix or descope something in Jira, then ask `What changed on ORB 2.4 since the last decision?` Expected: score before and after, the risks cleared (and whether they were fixed or descoped), the new ones, and the decision trail with a link to the record. A normal assessment also adds one line "Since the last decision...".
9. The page: open the project **ORB** in Jira and click the **Release gate** tab (in the project's navigation; on some sites under "Apps"). Expected: every open version with its verdict and score, then the selected version's arithmetic, its risks linked to Jira, what changed since the last decision and the decision trail. It reads only; every change stays in Rovo, behind a confirmation card.

## How the gate works

Each finding removes a fixed number of points from 100.

| Rule | Severity | Weight | Triggered when |
|---|---|---|---|
| Critical bug still open | blocker | 20 | A bug with priority Critical or Highest is not in the Done category |
| Breaking change without migration notes | blocker | 20 | Label `breaking-change` and no "Migration" text in the description |
| Issue not done | major | 8 | The issue is in the version but not Done (open critical bugs are not counted twice) |
| Missing description | minor | 3 | Description empty or shorter than 20 characters |
| Not estimated | minor | 3 | A story or task (not a bug, epic or sub-task) has no story points |

**Verdict:** GO only if there is no blocker and the score is at least 80. An empty version is NO-GO.

### Team rules

Every team has its own conventions, so the gate is configurable per Jira project, from the chat:

| What a team can change | Example request |
|---|---|
| GO threshold (0 to 100) | `Set the GO threshold of ORB to 90` |
| Labels that mark a breaking change | `Treat api-break as a breaking change` |
| Priority names that count as critical | `Our critical priorities are P0 and P1` |
| The word that documents a breaking change | `Use "upgrade guide" as the migration keyword` |
| The weight of each rule, or switch off a minor rule | `Switch off the estimate rule` |

- **Stored on the project itself**, as the Jira project property `go-no-go-rules`. No app storage, nothing leaves Jira.
- **Only a project admin can change them.** The write is made as the user, and Jira requires Administer Projects. It runs after Rovo's confirmation card, like every write.
- **Blockers always block.** A blocker rule can be re-weighted but never switched off, and a lower threshold never lets a blocker through. This is enforced in `src/config.js` and checked by the benchmark on 500 random team configurations.
- **Every answer says which rules it used**, and the Confluence decision record lists them, so a decision can be defended with the rules of the day.
- Without stored rules, the defaults above apply: the app behaves exactly as shipped.

## Measured results

### Live, on the demo site (18 December 2026)

- **8 of 8 planted risks found, no false positive** on version 2.4.0; **0 findings** on the clean version 2.5.0.
- **Live fix:** closing ORB-1 in Jira moves the score from 20 to 40 on the next question.
- **Full release:** moving ORB-2 and ORB-5 out gave 48; the release was refused at 48; after fixing ORB-1 and ORB-3 the score was 88 and the version was released.
- **Response time in Rovo Chat:** 8 to 11 seconds per answer. After confirmation, Jira writes took 7 to 12 seconds and publishing to Confluence 9 seconds.

### Live load test: 200 issues in one version (20 December 2026)

A second fictional project, NOVA "Nova Web (fictional load test)", holds one version 7.0.0 with **200 issues** (NOVA-1 to NOVA-200), so the app reads **2 pages** of `search/jql` results. The expected answer was written down before the test: 11 planted risks, 9 traps that must not be flagged (critical bugs already done, breaking changes with their Migration section, a description of exactly 20 characters, bugs without points), score 23, NO-GO. Anyone can rebuild it with [`demo/seed-load-test-in-browser.js`](demo/seed-load-test-in-browser.js).

| Check, on the production app in Rovo Chat | Result |
|---|---|
| Verdict and score | NO-GO, 23 / 100, as expected |
| Planted risks found, with the right key and rule | 11 / 11 |
| Traps flagged by mistake | 0 / 9 |
| Same answer in 3 new conversations | 3 / 3 (same score, same keys) |
| Facts read | 200 issues, 197 done, 507 / 511 story points |
| Response time in Rovo Chat, question to full answer | 11.6 to 13.6 seconds (3 runs) |
| Release gate page, open to the version row with its verdict | 8.7 seconds |

Times are wall-clock, measured by our browser script on one site on one day: they include Rovo's own reasoning and will vary.

### Synthetic benchmark (`npm run bench`)

The benchmark generates 500 fictional Jira versions (16,107 issues, 3 to 60 per version) as **raw Jira REST responses**: ADF descriptions, status categories, English and French names (`Bogue`, `Sous-tâche`, `Terminé(e)`, `Critique`), story points on two different custom fields. It plants risks and records the expected findings while generating, without calling the code under test. It also adds traps that must **not** be flagged: a critical bug already done, a breaking change with its Migration section, epics, sub-tasks and bugs without points, a description of exactly 20 characters.

| Check | Result (seed 42) |
|---|---|
| Planted risks found (recall) | 6,632 / 6,632 |
| Findings that were planted (precision) | 6,632 / 6,632 |
| Score equal to the expected score | 500 / 500 versions |
| Verdict equal to the expected verdict | 500 / 500 (83 GO, 417 NO-GO) |
| Same result with the issues in reverse order | 500 / 500 |
| NO-GO versions the release guard let through | 0 / 500 |
| Score equal to the expected score under a random team configuration | 500 / 500 |
| Versions with a blocker that a random team configuration turned into GO | 0 / 500 |
| Gate computation time | 0.04 ms per version on a laptop |

**What this proves, and what it does not.** It proves that the code applies its written rules exactly, on varied and localised data, including edge cases. It does not prove that these rules are the right ones for your team, or measure accuracy on real-world backlogs. A smaller run of the benchmark is part of `npm test`.

### Memory between decisions

A gate that forgets is a gate you re-explain every Monday. Each time a decision is recorded (a decision record published, or a version released, both after a confirmation card), Go/No-Go keeps a small snapshot of the gate on the Jira project, as the project property `go-no-go-history`:

- **What is kept:** the time, the verdict, the score, the threshold, which rules were used, the issue keys of the version and the failing rule of each finding. No summary, no description, no user name. At most 8 snapshots per version and 12 versions, well under Jira's 32,768 character limit ([`src/history.js`](src/history.js)).
- **What it gives:** `What changed on ORB 2.4 since the last decision?` compares the live release with the last snapshot: score and verdict before and after, risks cleared (told apart: *fixed in Jira* or *issue no longer in the version*), new risks, issues added or removed, and rule changes in between. Every live assessment also adds one line about it.
- **Who can write it:** project admins write it as themselves. For a Product Owner who is not a project admin, the app writes it as the app, but only after Jira confirms (`GET /rest/api/3/mypermissions`) that this user can browse the project. It holds nothing the user could not already see.

### The Release gate page

A **Release gate** tab in every Jira project ([`src/frontend/index.jsx`](src/frontend/index.jsx), UI Kit only). No question to type: every open version with its verdict, score, blockers and last decision; then, for the selected version, the score arithmetic, a progress bar, every risk linked to its issue, what changed since the last decision, the decision trail, and the questions to ask Rovo to act. The page calls the same code as the agent ([`src/resolver.js`](src/resolver.js)), so the page and the agent never disagree. It only reads, as the viewer.

![The Release gate tab in Jira: open versions, the arithmetic, what changed since the last decision, every risk linked to Jira](docs/img/release-gate-page.png)

<sub>Real screenshot of the demo site, after a decision was recorded at 20 and ORB-2 and ORB-5 were moved out. All data is fictional.</sub>

### What it is not

The score tells you which rules failed. It does not predict how users will feel about a release, and it does not decide for you: every write waits for a human.

## Architecture

```mermaid
flowchart LR
  U([Product Owner]) -->|plain English| R[Rovo Chat<br/>agent Go/No-Go]
  R -->|5 GET actions| F[Forge functions<br/>src/index.js]
  R -->|5 write actions<br/>after a confirmation card| F
  G([Release gate tab<br/>in each Jira project]) -->|invoke, read only| S[Resolver<br/>src/resolver.js] --> F
  F -->|asUser| J[(Jira REST v3<br/>versions, search/jql,<br/>edit issue, comment,<br/>release version,<br/>project properties:<br/>rules, history)]
  F -->|asApp after the user's<br/>permission check| C[(Confluence REST<br/>decision page)]
  F --> P[Pure logic, unit tested<br/>normalize, scoring, notes,<br/>record, plans, config, history]
  P -->|facts and arithmetic| R
```

- **Read actions (GET):** `assess-release-readiness` (with optional `descope` simulation), `draft-release-notes`, `get-release-issues`, `get-gate-rules`, `compare-with-last-decision`.
- **Write actions, each behind a confirmation card:** `move-issues-out-of-release` (UPDATE), `comment-on-blockers` (CREATE), `release-version` (UPDATE), `publish-decision-record` (CREATE), `update-gate-rules` (UPDATE).
- **What gets written is decided by code.** `src/plans.js` only moves keys that are really in the release, merges several blockers of one issue into one comment, and refuses to release a version that is not GO, re-checked from live Jira data at the moment of release.
- **Scopes, each tied to an action:** `read:jira-work` (read the version and the team rules), `write:jira-work` (move issues out, comments), `manage:jira-project` (mark a version released, store the team rules and the decision history), `read:space:confluence`, `write:page:confluence`, `read:content.permission:confluence` (publish, after checking the user may edit the space). Endpoints, permissions and scopes were read in Atlassian's official REST v3 OpenAPI spec.
- **Guided next step:** a `followUpPrompt` makes Rovo suggest the next useful step in release order with the real Jira keys, and never suggests releasing a NO-GO version.
- **One Jira page:** `jira:projectPage` with `render: native` (UI Kit), its resolver reuses the action code.
- **No LLM call from our code, no app storage (team rules and history live on the Jira project), no external egress.** Rovo does the conversation; our functions provide data and arithmetic.

| Benefit for the PO | Capability | Code |
|---|---|---|
| A verdict they can defend | Fixed rules, same input gives same output | `src/scoring.js` |
| Every risk is traceable | Each finding carries its Jira key | `findRisks()` |
| A number anyone can recompute | Score formula returned with every assessment | `explainScore()` |
| The Friday lever: cut scope | Descoping simulation with the same rules, nothing written | `simulateDescope()` |
| From verdict to done | Move issues out, comment on blockers, release, each after a confirmation card | `src/plans.js`, `src/jira.js` |
| A gate the model cannot bypass | Release re-checked from live Jira data and refused unless GO | `releaseGuard()` |
| Notes ready for stakeholders | Shipped items only, by theme, breaking changes first, unshipped work listed apart | `src/notes.js` |
| A decision record to share | One Confluence page, after a confirmation card and a permission check | `src/record.js`, `src/confluence.js` |
| Remembers what was decided | Snapshot per decision, live comparison, decision trail | `src/history.js` |
| Visible without asking | Release gate tab in every project, same code as the agent | `src/frontend/index.jsx`, `src/resolver.js` |
| Works on any Jira site | Story point fields and issue types discovered at run time, French and English names | `src/normalize.js`, `src/jira.js` |

### Real challenges

- `GET /rest/api/3/search` now returns 410 Gone. The app uses `/rest/api/3/search/jql` with token pagination.
- Story point fields have different ids per site, and issue type names are localised. Both are discovered at run time.
- Confluence REST v2 rejects classic scopes ("scope does not match"); it needs granular scopes.
- `asUser()` calls to Confluence from a Rovo chat opened in Jira kept asking for authentication on our test site. Writes now run as the app, gated by Confluence's own permission check for the chatting user (account id from the Forge context, never from model inputs).
- The Jira search index lags right after an edit, so the live score after moving issues out is computed from the remaining issues, not from a new search.

## What's next

- **A real team.** The author will present Go/No-Go to the Product Owner team at their company, a global container shipping line, as a candidate for their own release checks. Their conventions will decide which rules become configurable first.
- Rules per issue type or per component, on top of the per-project rules.
- Notify the owners of new risks that appeared since the last decision.
- Running the gate from Jira Automation before a release date.

## Limits

- Teams can tune thresholds, names and weights, but the five rules themselves are fixed. A new kind of rule needs a change in `src/scoring.js`.
- Releasing needs the Administer Projects permission in Jira, as it does by hand. A PO without it gets a clear refusal.
- Moving issues out unschedules them unless the user names a target version. The app does not create versions.
- Comments are posted again if the user asks again; the app does not deduplicate them.
- The decision record is a new page each time; the app does not update earlier records.
- The write permission check uses "can edit the space home page" as the test, which is stricter than "can create pages" on some sites.
- Themes come from the first Jira component of each issue. Issues without a component go to "General".
- Versions with more than 2,000 issues are truncated (20 pages of 100).

## Development

```
npm install
npm test              # 53 tests, node:test, no extra dependency
npm run bench         # 500 synthetic versions; SEED and VERSIONS can be set
forge deploy -e development
forge install --upgrade
```

All demo and benchmark data in this repository is fictional.
