# Go/No-Go: privacy policy

Last updated: 18 December 2026.

Go/No-Go is a Forge app for Jira and Confluence Cloud. It runs entirely on Atlassian's Forge platform.

## What the app reads

When a user asks the Go/No-Go Rovo agent about a release, the app reads, at that moment and only for that request:

- the Jira project and its versions,
- the issues of the requested version (summary, status, type, priority, labels, components, description, story points),
- the list of Jira fields, to find the story point fields.

Jira reads are made as the user, so the app only sees what the user can already see.

## What the app writes

Only when the user asks for it and confirms Rovo's confirmation card, the app creates **one new Confluence page** (the decision record) in the space the user names. Before writing, the app checks with Confluence that this user can read the space and edit its home page. The app never edits or deletes existing content.

## What the app stores

Nothing. The app has no database, no storage, and keeps no copy of Jira or Confluence data, account ids or chat content after a request ends. It sends no data outside Atlassian: it declares no external egress. When a request fails, a technical error message may appear in the app's Forge logs, which Atlassian retains under its own policies.

## Third parties

None. The app calls no external service and no language model API. The conversation is handled by Atlassian Rovo under Atlassian's own terms.

## Contact

See the support contact on the app's installation page.
