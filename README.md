# Go/No-Go

**A deterministic release gate for Product Owners, built on Rovo.**

It is Friday before a release. The Product Owner must say go or no-go, then write the release notes for stakeholders. They ask Rovo:

> Where are we on release 2.4 of ORB, and what is blocking?

Go/No-Go reads the Jira version, computes a readiness score with fixed rules, lists every risk with its Jira key, and drafts release notes grouped by theme. The score is computed by code, not by the model. The model reads the result and explains it. It never invents an issue, a status or a number.

## For judges

| Time | Path |
|---|---|
| 1 minute | Watch the video. The score changes live when a blocker is fixed in Jira. |
| 5 minutes | Install, seed the demo data, ask the three conversation starters. |
| 15 minutes | Also fix a planted risk in Jira, ask again, read `src/scoring.js` and run `npm test`. |

### Install and test (5 minutes)

1. Install the app on your Atlassian site with the installation link from the Devpost page (Jira, site admin needed). The site needs Rovo, for example a Forge demo site.
2. Create the fictional demo data. Open your Jira site in the browser, open the DevTools console, paste the content of [`demo/seed-in-browser.js`](demo/seed-in-browser.js) and press Enter. It creates a project `ORB` ("Orbit Mobile (fictional demo data)") with two versions:
   - `2.4.0`: 15 issues with 8 planted risks.
   - `2.5.0`: 10 clean, shipped issues.
   It uses your logged-in session, needs Jira admin rights, and refuses to run twice on the same project.
3. Open Rovo Chat, pick the agent **Go/No-Go**, and try:
   - `Where are we on release 2.4 of ORB, and what is blocking?` Expected: **NO-GO, score 20/100**, blockers ORB-1, ORB-2, ORB-3.
   - `Can we ship 2.5.0 of ORB?` Expected: **GO, score 100/100**.
   - `Write the release notes for ORB 2.4.0` Expected: a NO-GO warning, then the notes by theme with every Jira key.
4. Prove it is not hard-coded: move **ORB-1** to Done in Jira, then ask again. Expected: **score 40/100**, ORB-1 no longer listed.

## How the gate works

Every rule is a small pure function in [`src/scoring.js`](src/scoring.js). Each finding removes a fixed number of points from 100.

| Rule | Severity | Weight | Triggered when |
|---|---|---|---|
| Critical bug still open | blocker | 20 | A bug with priority Critical or Highest is not in the Done category |
| Breaking change without migration notes | blocker | 20 | Label `breaking-change` and no "Migration" text in the description |
| Issue not done | major | 8 | The issue is in the version but not Done (open critical bugs are not counted twice) |
| Missing description | minor | 3 | Description empty or shorter than 20 characters |
| Not estimated | minor | 3 | A story or task (not a bug, epic or sub-task) has no story points |

**Verdict:** GO only if there is no blocker and the score is at least 80. An empty version is NO-GO.

| Benefit for the PO | Capability | Code |
|---|---|---|
| A verdict they can defend | Fixed rules, same input gives same output | `src/scoring.js` |
| Every risk is traceable | Each finding carries its Jira key | `findRisks()` |
| Notes ready for stakeholders | Shipped items only, by theme, breaking changes first, unshipped work listed apart | `src/notes.js` |
| Works on any Jira site | Story point fields and issue types are discovered, French and English names handled | `src/normalize.js`, `src/jira.js` |
| Sees only what the user may see | All Jira calls are read-only and made as the user | `src/jira.js` |

## Measured results

Measured on the fictional demo dataset (25 issues, 2 versions, 8 planted risks):

- **Planted risks found: 8 of 8, with no false positive** on version 2.4.0, and **0 findings** on the clean version 2.5.0. Checked by `npm test` against the raw Jira response captured from the demo site, and end to end in Rovo Chat.
- **Live fix:** closing ORB-1 in Jira moves the score from 20 to 40 on the next question.

The dataset is small and was written by the author, so these numbers show the rules behave as specified. They do not measure accuracy on real-world backlogs.

## Architecture

```
Rovo Chat  ->  rovo:agent "Go/No-Go" (prompt: never compute, always cite keys)
                 |  calls one of 3 actions (actionVerb GET)
                 v
           Forge functions (src/index.js)
                 |  api.asUser().requestJira (read:jira-work only)
                 v
           Jira REST v3: project, versions, fields, search/jql
                 |
                 v
           normalize.js -> scoring.js -> notes.js   (pure, unit tested)
```

- **Actions:** `assess-release-readiness`, `draft-release-notes`, `get-release-issues`.
- **Scope:** `read:jira-work` only. The app writes nothing anywhere.
- **No LLM call from our code.** Rovo does the conversation, our functions provide data and arithmetic.

## Limits

- The rules are a fixed, opinionated set. Teams with other conventions (another label for breaking changes, another priority scheme) would need to adapt `src/scoring.js`.
- Release notes are a draft to paste into Confluence. The app does not publish pages.
- Themes come from the first Jira component of each issue. Issues without a component go to "General".
- Versions with more than 2,000 issues are truncated (20 pages of 100).

## Development

```
npm install
npm test              # 13 unit tests, node:test, no extra dependency
forge deploy -e development
forge install --upgrade
```

All demo data in this repository is fictional.
