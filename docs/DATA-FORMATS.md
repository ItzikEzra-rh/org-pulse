# Data File Formats

## AutoFix snapshot freshness

The OSAC AutoFix API reads `ai-impact/autofix-data.json` through storage on each
request. External snapshot replacements are visible without a backend restart or
server-initiated Jira refresh. The API continues to expose `pipelineState`
(`autofix-blocked` displays as **AI Blocked**) rather than raw Jira labels.

AutoFix issue records in the snapshot and the project-qualified
`sources/autofix/issues.json` artifact carry Jira `created` for display and Jira
`updated` for reporting windows and trend buckets. Issue records may also carry
`terminalAt`: the ISO timestamp of the latest changelog addition of the terminal
label (`null` when unavailable, e.g. for non-terminal issues). Terminal states
are `autofix-merged`, `autofix-rejected`, `autofix-max-retries` and
`autofix-researched`. `terminalAt` takes precedence for terminal issues in every
window when present; `updated` is the fallback. Non-terminal issues always use
`updated`. Rows with missing or invalid `updated` are still served in the
dataset and count toward the all-time total. They need a valid timestamp to
enter an Updated-based window.

The app's self-refresh drops issues before serving: any issue whose classified
`pipelineState` is `unknown`, and any non-terminal issue whose normalized
(trimmed, lowercased) Jira status is inactive — `closed`, `resolved`, `done`,
`release pending`, `verified` or `on_qa`. Terminal pipeline states are exempt
from the status filter and are always kept. The same filtering applies before
changelog (`terminalAt`) fetching, so closed non-terminal issues are not sent
to Jira at all.

Two optional sidecar-produced status objects accompany the OSAC API response and
module diagnostics:

- `collectionStatus`, from `ai-impact/autofix-collection-status.json`: includes
  `schemaVersion: 1`, `status`, `lastSuccessfulRunAt`, `completedAt`,
  `collectedSnapshotFetchedAt`, `issueCount`, `contentChanged`, `jobId`, `jobUrl`,
  and `pipelineId`. A successful CI run with unchanged issue content still emits
  this artifact, without committing a timestamp-only snapshot update.
- `syncStatus`, from `pipeline-sync-status.json`: includes `schemaVersion: 1`,
  `revision`, and `lastSuccessfulSyncAt`. This records the last successful sidecar
  publication or validation of an unchanged revision.

Missing status files produce `null`; older sidecars remain supported. Collection
status is unknown when no heartbeat has been observed. If artifacts become
unavailable, the sidecar retains the last observed successful heartbeat, so its
timestamp must be used when assessing its age. The snapshot's existing `fetchedAt`
records the data version served by the API, not the time of every successful CI
run. These status objects apply to the OSAC pipeline; project-qualified artifact
responses retain their own freshness contract.

To verify an update, compare the collector heartbeat, synced revision, and API
snapshot, then check the issue and its pipeline state in the dashboard. A backend
restart can clear an old process cache during recovery. The cache-delete endpoint
also clears stored datasets, so it is not a substitute for reloading synced data.

This document describes the JSON structure of all files stored in the `data/` directory (production) and `fixtures/` directory (demo mode). **Demo fixtures must always match production format** — see [Fixture Rules](#fixture-rules) below.

## Project-qualified publication envelope

Project-aware collectors publish artifacts under `projects/{projectId}/` and
wrap the raw collector result in an envelope. The envelope keeps project
identity and source evidence separate from any derived product policy.

```json
{
  "schemaVersion": 1,
  "projectId": "flightctl",
  "profileRevision": "flightctl-2026-09-22-1",
  "artifactKey": "releases/registry.json",
  "source": {
    "id": "jira-versions",
    "kind": "jira",
    "endpoint": "https://example.atlassian.net/rest/api/3/project/EDM/version",
    "revision": null,
    "runId": null
  },
  "generatedAt": "2026-09-22T11:00:00.000Z",
  "fetchedAt": "2026-09-22T11:01:00.000Z",
  "observedAt": "2026-09-22T11:01:00.000Z",
  "attemptedAt": "2026-09-22T11:01:00.000Z",
  "publishedAt": "2026-09-22T11:01:00.000Z",
  "state": "supported",
  "freshness": "fresh",
  "partial": false,
  "error": null,
  "lastKnownGood": null,
  "data": {}
}
```

`state` is one of `supported`, `unavailable`, `inaccessible`, `empty`,
`inapplicable`, `disabled`, `source-only`, or `error`. `freshness` is one of
`fresh`, `stale`, `expired`, or `unknown`. A failed publication leaves the
project-qualified artifact untouched and writes a separate stale/error status
record with the previous artifact's last-known-good metadata. `source.endpoint`
is the actual source endpoint when known and `null` otherwise. `observedAt` uses
an explicit observation timestamp, or the explicit fetch timestamp for
`supported` and `empty` publications. Otherwise it is `null`. A failed
publication retains the prior artifact's source, `generatedAt`, `fetchedAt`,
and `observedAt` (or explicit nulls when absent), while `attemptedAt` records
the new attempt.

## Project profiles and generations

The data repository owns canonical profiles under
`config/projects/{projectId}.json` and publishes sanitized projections under
`projects/{projectId}/profile.json`. `projects/index.json` lists the published
profiles. The index must use `schemaVersion: 1` and contain a non-empty
`projects` array. Each entry requires a unique normalized `projectId`, a
non-empty `displayName`, a 16-character lowercase hexadecimal
`profileRevision`, and `profileKey` equal to
`projects/{projectId}/profile.json`. Every entry must resolve to a valid
published profile whose ID, display name, and revision match the index.
Missing, empty, malformed, or duplicate index-level discovery data is reported
as unavailable instead of being treated as a projectless single-project
deployment. A valid one-entry index (OSAC included) renders no selector, but
the shell still qualifies every URL and request with that project's ID, exactly
as in a multi-project deployment. The app never maintains a second source
registry.
Core demo mode includes a valid one-entry OSAC publication fixture.

A single project's missing, invalid, or index-mismatched profile is isolated
and skipped rather than failing discovery for every project, since project
generations publish independently and one can briefly lag the index during a
sync. If no project passes validation, discovery still fails. Project
discovery keeps its strict 503 response for index-level failures and for that
no-valid-projects case; the app retries HTTP 503 up to four times (five
requests maximum), with 1, 2, 4, and 8 second delays, before reporting
unavailable.

In a sidecar-managed volume, `projects/{projectId}/current.json` points to an
immutable generation under `projects/{projectId}/generations/{generationId}/`.
The pointer is replaced atomically. Local development may read the direct
published path before a sidecar generation has been materialized. A project
profile contains `schemaVersion`, `profileRevision`, `projectId`, Jira identity,
source-qualified repositories/sources, team IDs, capability metadata, and
provenance. Credentials and access grants are not profile fields.

## Project-qualified People & Teams roster (`GET /api/modules/team-tracker/roster`)

For any registered `projectId`, this endpoint returns the normalized
`ProjectPeopleTeamsResponse` read model instead of the legacy `RosterResponse`
shape (`orgs`/`vp`/`managerNames`, derived from [People Registry](#people-registry--datateam-dataregistryjson)
data); an unset `projectId` keeps returning the legacy response. The two shapes are never merged — callers branch on
`Array.isArray(response.teams)` (see `isNormalizedModel` in
`shared/client/composables/useRoster.js`).

```json
{
  "projectId": "flightctl",
  "availability": "available",
  "reason": null,
  "publicationState": "supported",
  "generatedAt": "2026-09-22T11:00:00.000Z",
  "teams": [
    {
      "key": "flightctl::team-1",
      "projectId": "flightctl",
      "id": "team-1",
      "displayName": "Core",
      "description": null,
      "state": null,
      "teamType": null,
      "memberAccountIds": ["acct-1"]
    }
  ],
  "people": [
    {
      "key": "flightctl::acct-1",
      "projectId": "flightctl",
      "accountId": "acct-1",
      "displayName": "Ada Lovelace",
      "active": true,
      "email": null,
      "teamIds": ["team-1"],
      "title": "Senior Engineer",
      "manager": null,
      "geo": "EMEA",
      "city": "Cork",
      "country": "IE",
      "location": "Cork, Ireland",
      "ldapUid": "ada-l",
      "identities": { "github": { "username": "ada", "source": "ldap" }, "gitlab": null },
      "managerRef": { "kind": "external", "ldapUid": "mhicks" }
    }
  ],
  "enrichment": { "state": "fresh", "partial": false, "generatedAt": "2026-09-22T11:05:00.000Z" },
  "auxiliaryManagers": {
    "mhicks": {
      "ldapUid": "mhicks",
      "displayName": "Mark Hicks",
      "title": "VP Engineering",
      "city": "Westford",
      "country": "US",
      "geo": "AMER",
      "location": "Westford, MA",
      "officeLocation": null,
      "costCenter": null,
      "identities": { "github": null, "gitlab": null },
      "managerRef": null
    }
  }
}
```

**Invariants:**
- Person identity is `(projectId, accountId)`; team identity is `(projectId, teamId)`. Display name is never an identity key — it can collide across people and must not be used for matching or navigation once `accountId` is present.
- `availability` is `available`, `empty` (publication read but no active team membership), or `unavailable` (see `reason` and `publicationState`); `empty`/`unavailable` return `teams: []`/`people: []`, never partial data.
- `title`, `geo`, `city`, `country`, `location`, `ldapUid`, `email`, and `identities` are `null`/`{}`, and `managerRef` is `null`, when not yet published by the project's roster/enrichment sources — never fabricated or inferred. `geo` is Geo/Region; `city`/`country`/`location` are physical location — the two are distinct and never substituted for each other. `ldapUid` is a verified IPA/LDAP uid for a matched person, never derived from name/email/Jira accountId.
- `manager` is always `null`. It predates enrichment and is kept, unpopulated, for response compatibility; `managerRef` is the enrichment-joined field and the two are never conflated.
- The project's roster publication (`sources/roster/registry.json`, see [Project-qualified publication envelope](#project-qualified-publication-envelope)) is the sole source for `key`/`accountId`/`displayName`/`active`/`email`/`teamIds`; there is no fallback to the legacy roster for a registered project, including when its publication is unavailable.
- Legacy team bookmarks (`<orgKey>::<teamName>`, where `orgKey` was the org-root uid) are resolved client-side. The normalized team carries no org, so the prefix is not verified: any prefix that is not a published project ID is accepted, and only an exact, unique `displayName` match resolves. A key with another published project's prefix, an unknown or duplicated name, or a team ID under an org prefix shows Team Not Found. A bookmark whose team was renamed, or whose name now collides, cannot be mapped.
- The legacy OSAC roster (`orgs`-based `RosterResponse`) remains a separate, parallel path used only when `projectId` is unset; it is not normalized to this shape.

### Roster-enrichment join (`sources/roster-enrichment/registry.json`)

`title`, `geo`, `city`, `country`, `location`, `ldapUid`, `identities`, and
`managerRef` are joined by `accountId` from the project's
`sources/roster-enrichment/registry.json` publication (produced by IPA/LDAP
enrichment), when available. The roster stays the sole source of `displayName`
and canonical identity — `ldapUid` is a verified, matched-person's own LDAP
uid, carried through for display and for linking out to the person's external
Rover directory profile. It is never a canonical Org Pulse identity key and is
never used for joining or internal Org Pulse navigation/routing.
Only a `matched` record populates these enriched fields; `unmatched`/`ambiguous`
records (and a missing join) leave them `null`/`{}`, identical to no enrichment
at all.

`managerRef` is a typed, opaque passthrough — not resolved, not rendered as a
name, not fed into RBAC — with shape `{kind:"roster",accountId}` |
`{kind:"external",ldapUid}` | `{kind:"unresolved",reason,ldapUid?}` | `null`
(unmatched, ambiguous, or a configured manager-chain root).

Top-level `enrichment` (`{state, partial, generatedAt}`) and `auxiliaryManagers`
(an object keyed by `ldapUid`, each value matching a person record plus
`ldapUid`/`displayName`) appear **only when an enrichment publication was
read**; they are omitted entirely when the publication is missing or invalid.
`enrichment.state` follows the publication's own freshness/partial signals and
never affects `availability`/`people`/`teams`. `enrichment.partial` mirrors the
publication's own `partial` flag independently of `state`, so a stale
last-known-good republish that is also missing records doesn't lose that
second signal (`state:"stale", partial:true`):

| Publication condition | Person fields | `enrichment` |
|---|---|---|
| fresh, not partial | joined | `{state:"fresh", partial:false, generatedAt}` |
| `freshness:"stale"` (last-known-good), not partial | joined | `{state:"stale", partial:false, generatedAt}` |
| `partial:true`, fresh | joined (present records only) | `{state:"partial", partial:true, generatedAt}` |
| `freshness:"stale"` and `partial:true` | joined (present records only) | `{state:"stale", partial:true, generatedAt}` |
| `freshness:"expired"`/`"unknown"` | not joined (`null`/`{}`) | `{state:"absent", generatedAt}` |
| missing, invalid schema, unsupported state, or project/identity mismatch | not joined | omitted |

A malformed `auxiliaryManagers` entry (missing `ldapUid`/`displayName`, or
whose `ldapUid` field disagrees with its own map key) is dropped individually
rather than omitting the whole enrichment join. A
`managerRef` with an unrecognized `kind` or missing kind-specific field
(`accountId` for `roster`, `ldapUid` for `external`, `reason` for
`unresolved`) degrades to `null` on the record that carries it, rather than
rejecting that record or the publication.

A mismatched `projectId` (envelope or `data`) is rejected the same as an
invalid publication — never joined, regardless of per-record content — so
enrichment can never leak another project's data.

**Known gap:** the reader honors whatever `freshness` the single artifact at
`sources/roster-enrichment/registry.json` declares, but the current producer
(`enrich-project-roster.py`) never writes `stale`/`expired`/`unknown` there —
on failure it preserves that artifact untouched (still reporting its old
`freshness:"fresh"`) and writes a diagnostic to a separate
`_publication/<key>.status.json` file instead, which this reader does not
consult. So `enrichment.state` can read `"fresh"` on data that is, in reality,
stale. `stale`/`expired`/`unknown` handling here is spec-correct per the
publication envelope contract but currently unreachable with this producer;
closing the gap means either the producer marking the main artifact stale on
failure, or a future reader change to also consult the status file — neither
is in scope here.

## Project-qualified Jira Trends and Team Comparison (`GET /trends`, `GET /team/:teamKey/metrics`)

For any registered `projectId`, these endpoints read the project's
`sources/jira-person-metrics/registry.json` publication (see
[Project-qualified publication envelope](#project-qualified-publication-envelope))
instead of the legacy global computation (`buildJiraTrends()` /
`deriveRoster()`-backed team metrics); an unset `projectId` keeps returning
the legacy response unchanged. As with `/roster`, there is no fallback to
legacy data for a registered project.
Both routes additionally merge in the project's GitHub contributions
publication (see
[Project-qualified GitHub Contributions](#project-qualified-github-contributions-get-apimodulesteam-trackerproject-contributions))
when it is available; GitLab has no project-qualified publication and is
always `null`.

`GET /trends?projectId=<id>` (`ProjectTrendsResponse`):

```json
{
  "projectId": "flightctl",
  "availability": "available",
  "reason": null,
  "publicationState": "supported",
  "partial": false,
  "generatedAt": "2026-10-14T00:00:00Z",
  "jira": {
    "2026-09": {
      "resolved": 3,
      "points": 10,
      "avgCycleTimeDays": 3,
      "byTeam": {
        "flightctl::team-1": { "resolved": 2, "points": 8, "avgCycleTimeDays": 2 }
      }
    }
  },
  "github": {
    "availability": "available",
    "partial": false,
    "overall": { "2026-09": 88 },
    "byTeam": { "flightctl::team-1": { "2026-09": 70 } }
  },
  "gitlab": null
}
```

`GET /team/:teamKey/metrics?projectId=<id>` (`ProjectTeamMetricsResponse`),
`teamKey` being `<projectId>::<teamId>`:

```json
{
  "teamKey": "flightctl::team-1",
  "available": true,
  "memberCount": 3,
  "aggregate": {
    "resolvedCount": 5,
    "resolvedPoints": 13,
    "inProgressCount": 2,
    "avgCycleTimeDays": 2.5,
    "lookbackDays": 365,
    "github": { "total": 88, "memberCount": 2, "contributorCount": 2 }
  },
  "members": [
    {
      "accountId": "fc-acc-1",
      "metrics": { "lookbackDays": 365, "resolvedCount": 2, "resolvedPoints": 8, "inProgressCount": 1, "avgCycleTimeDays": 2.0 }
    }
  ],
  "resolvedIssues": [
    { "key": "FLPATH-101", "summary": "Fix agent reconnect loop", "issueType": "Bug", "status": "Closed", "resolution": "Done", "storyPoints": 5, "resolutionDate": "2026-09-15T00:00:00.000+0000", "cycleTimeDays": 3.0, "accountId": "fc-acc-1" }
  ],
  "inProgressIssues": [
    { "key": "FLPATH-110", "summary": "Add device health probe", "issueType": "Story", "status": "In Progress", "storyPoints": 2, "resolutionDate": null, "accountId": "fc-acc-1" }
  ],
  "partial": true
}
```

**Invariants:**
- `members`/`resolvedIssues`/`inProgressIssues` are built from the publication's own `people[]` filtered to this team's `teamIds` membership — identity is always `accountId`, never a display name (the publication doesn't carry one). The client joins `accountId` against the roster response's `people[]` to resolve a display name for issue-assignee rendering.
- A roster member with no record in `people[]` (not yet collected, or collection failed with nothing to carry forward) simply has no entry in `members` — the client treats that absence as unavailable, the same convention `readProjectPersonMetrics` uses for a single person, never a fabricated zero.
- `resolvedIssues`/`inProgressIssues` are a flat concatenation across the team's members' own `resolved.issues`/`inProgress.issues`, each carrying that issue's own fields plus `accountId`; a multi-team member's issues appear once per team response (scoped per request), matching how `byTeam` in `ProjectTrendsResponse` attributes a shared person to each of their teams.
- `jira` buckets are keyed by `YYYY-MM` (the issue's `resolutionDate` month) and built entirely from the publication's `people[].resolved.issues`; `byTeam` keys are project-qualified team keys, matching `team.key` in the roster response.
- `github` is `null` on `ProjectTrendsResponse`/`ProjectTeamMetricsResponse` whenever the project contributions publication (see [Project-qualified GitHub Contributions](#project-qualified-github-contributions-get-apimodulesteam-trackerproject-contributions)) is `unavailable`, or (for `ProjectTeamMetricsResponse`) the team has no members with a resolved GitHub identity in that publication — never a fabricated zero. Otherwise it is built from that publication's `people[].github`, never from the legacy username-keyed caches. `gitlab` is always `null`: no project-qualified GitLab publication exists. The client keeps GitLab's panel/metric options visible but disabled as Unsupported for project mode.
- `ProjectTrendsResponse.github.overall`/`byTeam` are keyed the same way as `jira` (`YYYY-MM`, then project-qualified team key for `byTeam`); a member of multiple teams contributes to each team's bucket once (not deduped across teams) and to `overall` once, mirroring `jira`'s cross-team semantics.
- Only published measurements appear in `github.overall`/`byTeam`: `overall: {}` means no monthly measurements were published, and a team with none has no `byTeam` key. Consumers must treat absence as unavailable, never as zero; a month with a published count of `0` is a genuine zero.
- `ProjectTeamMetricsResponse.aggregate.github.memberCount`/`contributorCount` are scoped to the contributions publication's own team membership, not the Jira roster's `memberCount` — the two publications are not guaranteed to agree on exactly who is on a team. `contributorCount < memberCount` means partial coverage: `total` covers only the measured members, and missing records are not zeroes.
- `aggregate.lookbackDays` (both responses) is the common `lookbackDays` across the team's/org's people; `null` when it's mixed, or any relevant person's window is unknown, so the UI never asserts a specific window some of the team's members can't back up.
- `availability`/`available` is `false`/`unavailable` whenever the publication's `state` is not `supported`/`empty`, or its `freshness` is not `fresh`/`stale` — never a fabricated zero. `reason` carries the publication `state` (e.g. `inapplicable`, `disabled`, `unavailable`, `error`) or `missing-publication` / `publication-not-fresh` / `no-published-people`.
- A publication whose top-level `projectId`, `artifactKey`, `schemaVersion`, or nested `data.projectId` does not match the request is rejected outright (never partially joined), so project isolation holds the same way it does for roster/enrichment.
- `partial` on `ProjectTrendsResponse` mirrors the publication's own `partial` flag (some people's metrics are stale carry-forward or missing); `partial` on `ProjectTeamMetricsResponse` is per-team (`team.partial`), set when any of that team's members are missing or stale. Both are additionally forced `true` when the `_publication/<key>.status.json` sidecar confirms the current profile's latest collection failed (see below), even though the preserved artifact itself still reports `freshness:"fresh"`.
- `availability: "available"` reflects whether the publication has any person records at all, not whether any of them have resolved issues in the requested window — a project with people but zero resolved issues this period still reports `"available"` with an empty `jira` object, same as MR !175's own `state: "empty"` meaning no roster people at all.

The producer (`fetch_project_jira_person_metrics.py`) always writes `freshness:"fresh"` on its main artifact, even across a collection failure that preserves a last-known-good artifact; the failure itself is recorded only in the separate `_publication/<key>.status.json` diagnostic. This reader consults that sidecar (matching the `jira-hygiene` reader's handling of the same generic project-publication contract): when it identifies a matching `projectId`/`profileRevision`/`artifactKey` with `state:"error"`, the preserved artifact is still served (never hidden as unavailable, matching the generic contract's "leaves the project-qualified artifact untouched" behavior) but reported `partial:true`, rather than silently fresh. A total collection failure with no prior good data still publishes `state:"error"`/`freshness:"unknown"` on the main artifact directly, which is correctly surfaced as unavailable without consulting the sidecar.

## Project-qualified GitHub Contributions (`GET /api/modules/team-tracker/project-contributions`)

For any `projectId`, this endpoint reads the project's
`sources/contributions/registry.json` publication (see
[Project-qualified publication envelope](#project-qualified-publication-envelope)),
joined by `(projectId, accountId)` — the same canonical identity used by
`/roster` and the Jira metrics readers. There is no fallback to the legacy
global `data/github-contributions.json`/`data/gitlab-contributions.json`
caches for a known project. GitLab is currently unpublished by this
collector: `gitlab` is always `null`, never a fabricated value.

```json
{
  "schemaVersion": 1,
  "projectId": "flightctl",
  "profileRevision": "84d6e4c515154de5",
  "artifactKey": "sources/contributions/registry.json",
  "source": { "id": "github-contributions", "kind": "github-contributions", "endpoint": ["https://api.github.com/graphql"], "revision": null, "runId": null },
  "generatedAt": "2026-10-05T11:15:00Z",
  "fetchedAt": "2026-10-05T11:15:00Z",
  "state": "supported",
  "freshness": "fresh",
  "partial": false,
  "error": null,
  "data": {
    "projectId": "flightctl",
    "personCount": 3,
    "resolvedCount": 2,
    "metric": { "name": "githubContributionCalendar", "scope": "github-wide", "unit": "contributionCount", "buckets": "month" },
    "repositories": [{ "fullName": "flightctl/flightctl", "role": "delivery" }],
    "people": [
      {
        "accountId": "fc-acc-1",
        "displayName": "Nadia Osei",
        "active": true,
        "teamIds": ["366df4de-dc38-4f71-9f0d-9916d450c20c"],
        "github": { "username": "nosei", "totalContributions": 214, "months": { "2026-09": 88 }, "fetchedAt": "2026-10-05T11:15:00Z" },
        "gitlab": null
      }
    ],
    "diagnostics": {
      "unresolvedIdentities": ["fc-acc-3"],
      "identityConflicts": [],
      "carriedForward": [],
      "failedFetch": [],
      "gitlab": { "state": "unavailable", "reason": "no reusable GitLab contribution collector and no validated GitLab identities published" }
    }
  }
}
```

The `GET /api/modules/team-tracker/project-contributions?projectId=<id>` response reshapes this into a stable read model:

```json
{
  "projectId": "flightctl",
  "availability": "available",
  "reason": null,
  "publicationState": "supported",
  "freshness": "fresh",
  "partial": false,
  "generatedAt": "2026-10-05T11:15:00Z",
  "fetchedAt": "2026-10-05T11:15:00Z",
  "metric": { "name": "githubContributionCalendar", "scope": "github-wide", "unit": "contributionCount", "buckets": "month" },
  "people": [
    {
      "key": "flightctl::fc-acc-1",
      "projectId": "flightctl",
      "accountId": "fc-acc-1",
      "displayName": "Nadia Osei",
      "active": true,
      "teamIds": ["366df4de-dc38-4f71-9f0d-9916d450c20c"],
      "github": { "username": "nosei", "totalContributions": 214, "months": { "2026-09": 88 }, "fetchedAt": "2026-10-05T11:15:00Z" },
      "gitlab": null,
      "contributionStatus": "collected"
    }
  ],
  "diagnostics": {
    "unresolvedIdentities": ["fc-acc-3"],
    "identityConflicts": [],
    "carriedForward": [],
    "failedFetch": [],
    "gitlab": { "state": "unavailable" }
  },
  "publicationError": null
}
```

**Producer contract (`fetch_project_github_contributions.py`):**
- Person identity is the project-qualified `accountId`, never the raw git login. The `accountId -> github username` mapping comes from the project's `sources/roster-enrichment/registry.json` publication (`identities.github.username`); a login is never guessed from a display name.
- `data.metric` describes a GitHub-wide (not repository-scoped) monthly `contributionCount` calendar — the same semantics as the legacy OSAC `github-contributions.json`. `data.repositories` is scope provenance from the project profile only; it does not narrow what is measured.
- `github: null` means the person has no resolved GitHub identity (`contributionStatus: "unresolved"`) or their fetch failed with nothing to carry forward (`contributionStatus: "failed"`); a genuine zero-contribution month is preserved, never confused with missing data.
- Two logins claimed by different `accountId`s is an identity conflict: neither account is attributed (`contributionStatus: "conflicted"`, `github: null`), and the pair is listed in `diagnostics.identityConflicts` (`{ github, accountIds }`).
- A fetch failure that still has a prior good value for that login carries it forward (`contributionStatus: "carried-forward"`) and sets `partial: true`/`freshness: "stale"` on the main artifact directly — unlike the Jira Hygiene/person-metrics producers, this collector does **not** always write `freshness: "fresh"` on partial success. A total fetch failure with nothing publishable raises and leaves the main artifact untouched; the failure is recorded only in `_publication/sources%2Fcontributions%2Fregistry.json.status.json` (same sidecar convention as the other project collectors), and the reader forces `freshness: "stale"` — not `partial`, which still only reflects `envelope.partial` — when that sidecar identifies a matching `projectId`/`artifactKey`.
- `state` is `"supported"` when the project roster has people, `"empty"` when it does not. The app reports an `"empty"` state as `availability: "empty"`, reason `"no-roster-people"` — not an error.
- A project that has never published this artifact at all (no file yet) reports `availability: "unavailable"`, reason `"not-collected"` — the same `200`-with-unavailable-model convention the Jira Hygiene reader uses, not a 404.
- `envelope.profileRevision` is checked against the currently loaded project profile's `profileRevision`. A mismatch (the roster/profile moved on since this artifact was published) is reported as `freshness: "stale"`, never silently `"fresh"` — the artifact is still served, following the same last-known-good-but-marked-non-fresh pattern used elsewhere in this contract, rather than being hidden as unavailable.
- `envelope.projectId`, `artifactKey`, `schemaVersion`, and nested `data.projectId` must all agree with the request; any mismatch is rejected outright (`502`), never partially joined — the same isolation guarantee as roster/enrichment/trends.

A representative fixture lives at `fixtures/projects/flightctl/sources/contributions/registry.json` (paired with that project's `sources/roster/registry.json` and `sources/roster-enrichment/registry.json` fixtures, sharing the same `accountId`s). `fixtures/projects/osac/sources/{roster,roster-enrichment,jira-person-metrics,contributions}/registry.json` provide the same four publications for the demo `osac` project, including auxiliary (external) managers.

## Shared Releases → Execute contract

The Releases Execute page keeps one OSAC-baseline layout for every project:
Feature List, Feature Tracking, and Epics by Release. Selecting a project changes
the project-qualified data and policy coverage shown in those tabs. It does not
select a second presentation. Feature Status remains hidden as in the existing
OSAC experience.

The data repository publishes the consumer snapshot below
`projects/{projectId}/releases/execution/`:

| Artifact | Purpose |
| --- | --- |
| `index.json` | Feature summaries, version options, hierarchy/coverage summaries, source references, and tracking release index |
| `features/{KEY}.json` | Feature detail, explicit Epic/child relationships, Jira fields, traceability, and provenance |
| `tracking-data-{URI-encoded-releaseId}.json` | Scope tracking: baseline, `initialScopeCount`, `completedCount`, per-feature `scopeChange`/`completion`/`addedFrom`, history coverage, and counts (see "Releases — Feature Tracking" below) |

Each artifact is a project-qualified publication envelope. The `projects/index.json`
entry, the sanitized project profile, and all Execute artifacts must agree on
`projectId`, `profileRevision`, and `executeRevision`. Artifacts in one immutable
project generation must also share `generationId`; each carries its own
`artifactKey`, state, freshness, partial flag, timestamps, source references,
and data. The Execute revision fingerprints the profile's `execution`
configuration. Sidecar publication exposes only a coherent generation; direct
data-repository paths support local development.

The shared consumer reads the same Jira issue and project release publications
as other collectors. It uses profile-configured Feature/Epic types, parent
fields, field mappings, repository roles, optional producers, and scope-baseline
policy. OSAC's established feature store remains the authoritative source for
its pipeline/Jira merge rules and existing metrics; migration carries those
values forward without recalculating them with different semantics. Flight
Control includes the Jira Feature inventory, including rows without AI markers
or pull requests. Direct Feature and Epic version assignments retain their
source; an inherited display value is not reclassified as a direct assignment.

`GET /execution/epics` also returns the project-wide `hierarchy` summary from
the selected index. `unparentedEpicCount` counts observed Epics that have no
configured Feature parent; the same Epics are called out in Epics by Release
because they cannot appear under a Feature. A missing or incomplete hierarchy
summary is shown as Unknown.

`null` means the value is unknown or its producer is unavailable; it is not
zero. An empty array with `state: "empty"` is a successful empty collection.
`state: "unavailable"`, `"error"`, or `partial: true` preserves that coverage
distinction. In particular, missing team attribution, an unsupported pipeline
producer, and unconfigured readiness or baseline policy stay Unknown. Jira
child status is separate from pipeline execution, Feature completion, and
release readiness. Workflow success never certifies any of those metrics.

The app's feature, detail, version, hierarchy, tracking, refresh, and config
routes resolve the requested `projectId` before reading or mutating project
data. Unknown project IDs return 404. Generated-project refresh/config edits
return a project-scoped unsupported response when no interactive producer is
configured. Per-feature refresh cooldown keys include both project and Feature
ID; the shared manual refresh lock is only reached after the OSAC legacy-writer
guard, so it cannot refresh or overwrite generated-project data. Exports and
audit events retain project identity. The Execute pages reject stale project
responses and never use another project's artifact as a fallback. Release
Planning keeps its separate config lock and storage path. The `/evidence`
endpoint remains a bounded release/workflow evidence reader; System Health's
Release Execution surface remains separate from the shared Execute tabs.

## Person Metrics — `data/people/{name}.json`

Filename is the person's display name lowercased with non-alphanumeric chars replaced by `_`.

```json
{
  "jiraDisplayName": "Alice Smith",
  "jiraAccountId": "5e41b8c03df51b0c937390ec",
  "fetchedAt": "2026-03-27T06:02:05.213Z",
  "lookbackDays": 365,
  "resolved": {
    "count": 54,
    "storyPoints": 139,
    "issues": [
      {
        "key": "PROJ-1234",
        "summary": "Fix login bug",
        "status": "Resolved",
        "resolution": "Done",
        "storyPoints": 3,
        "resolutionDate": "2026-03-26T18:40:28.603+0000",
        "cycleTimeDays": 4.5
      }
    ]
  },
  "inProgress": {
    "count": 1,
    "storyPoints": 1,
    "issues": [
      {
        "key": "PROJ-5678",
        "summary": "Add feature",
        "status": "In Progress",
        "storyPoints": 1,
        "resolutionDate": null
      }
    ]
  },
  "cycleTime": {
    "avgDays": 8.6,
    "medianDays": 2.4
  }
}
```

**Notes:**
- For data generated by org-pulse-data, `inProgress` follows Jira's In Progress status category, which can include review and QA stages. The in-app collector uses a separate status-name filter.
- `resolution` is the Jira resolution name (e.g., `"Done"`, `"Fixed"`) or `null` for unresolved issues. Issues with no-work resolutions (`"Won't Do"`, `"Obsolete"`, `"Duplicate"`, `"Cannot Reproduce"`) are excluded from resolved metrics at fetch time.
- `resolutionDate` uses ISO 8601 with timezone offset (e.g., `"2026-02-26T08:23:28.000+0000"`), NOT simple `YYYY-MM-DD`
- `lookbackDays` is currently 365 for most users but may vary
- `cycleTimeDays` on individual issues can be fractional

## GitHub Contributions — `data/github-contributions.json`

```json
{
  "users": {
    "username": {
      "totalContributions": 215,
      "months": {
        "2025-03": 11,
        "2025-04": 6,
        "2026-01": 27
      },
      "fetchedAt": "2026-03-27T06:03:48.669Z",
      "username": "username"
    }
  }
}
```

## GitHub History — `data/github-history.json`

```json
{
  "users": {
    "username": {
      "months": {
        "2025-03": 11,
        "2025-04": 6,
        "2026-01": 27
      },
      "fetchedAt": "2026-03-27T06:03:48.669Z"
    }
  }
}
```

**Important:** Monthly data is nested under a `months` key, NOT flat on the user object.

## GitLab Contributions — `data/gitlab-contributions.json`

```json
{
  "users": {
    "username": {
      "totalContributions": 42,
      "months": {
        "2025-12": 10,
        "2026-01": 15
      },
      "fetchedAt": "2026-03-27T06:01:19.791Z",
      "source": "graphql",
      "username": "username",
      "instances": [
        { "baseUrl": "https://gitlab.com", "label": "GitLab.com", "contributions": 20 },
        { "baseUrl": "https://gitlab.internal.example.com", "label": "Internal", "contributions": 22 }
      ]
    }
  }
}
```

## GitLab History — `data/gitlab-history.json`

```json
{
  "users": {
    "username": {
      "months": {
        "2025-12": 10,
        "2026-01": 15
      },
      "fetchedAt": "2026-03-27T06:01:19.791Z"
    }
  }
}
```

**Important:** Same nested `months` structure as GitHub history.

**Note on `source` field:** In `gitlab-contributions.json`, the `source` field indicates the API used to fetch the data. Currently the only value is `"graphql"` (GitLab GraphQL API).

**Note on `instances` field:** When multi-instance GitLab is configured, each user's entry includes an `instances` array showing per-instance contribution breakdowns. Users with no contributions on a given instance will not have that instance listed. Legacy data without `instances` is treated as a single default gitlab.com instance by the frontend.

## Site Config — `data/site-config.json`

Platform-level configuration for the site. Created when an admin saves settings in Settings > General.

```json
{
  "titlePrefix": "AI Engineering",
  "authEmailDomain": "cluster.local"
}
```

**Notes:**
- `titlePrefix` is a string (max 100 characters). When non-empty, it's shown as a subtitle in the sidebar and prepended to the page title.
- `authEmailDomain` is a string (max 253 characters, valid RFC 1123 domain). When set, role assignments normalize emails to this domain so that LDAP-provided emails (e.g. `user@redhat.com`) match OAuth proxy emails (e.g. `user@cluster.local`). Can also be set via the `AUTH_EMAIL_DOMAIN` env var, which takes precedence.
- If this file doesn't exist, both fields default to `""` (empty string).

## Messages — `data/messages.json`

Admin-created announcements stored as a JSON array. Merged with computed provider messages at `GET /api/messages`.

```json
[
  {
    "id": "admin:1717200000000",
    "type": "info",
    "text": "Scheduled maintenance on Saturday 10 AM - 12 PM UTC.",
    "link": {
      "label": "Details",
      "href": "https://status.example.com"
    }
  }
]
```

**Notes:**
- `id` is auto-generated as `admin:<timestamp>` on creation.
- `type` is one of: `"warning"`, `"info"`, `"error"`. Determines banner color in the UI.
- `text` is a plain-text string (no HTML or markdown).
- `link` is either `null` or an object with non-empty `label` and `href` strings. `href` must be an `http(s)://` or `#` URL (no `javascript:` or `data:` URIs).
- Created on first `POST /api/admin/messages`. Lives in the PVC-mounted `data/` directory.
- No update API — to change a message, delete and re-create it.

## Roster Sync Config — `data/team-data/config.json`

Stores the consolidated configuration for automated roster building (merged from the former `roster-sync-config.json` and IPA config). Managed via the Settings UI and the `POST /api/admin/roster-sync/config` endpoint.

```json
{
  "orgRoots": [
    { "uid": "jsmith", "displayName": "Jane Smith" }
  ],
  "googleSheetId": "1ABCdef...",
  "sheetNames": ["Sheet1", "Sheet2"],
  "githubOrgs": ["my-org"],
  "gitlabGroups": ["my-group"],
  "gitlabInstances": [
    {
      "label": "GitLab.com",
      "baseUrl": "https://gitlab.com",
      "tokenEnvVar": "GITLAB_TOKEN",
      "groups": ["my-group"],
      "excludeGroups": ["redhat/rhel-ai/core/mirrors"]
    }
  ],
  "teamStructure": {
    "nameColumn": "Name",
    "teamGroupingColumn": "Team",
    "customFields": [
      {
        "key": "focus_area",
        "columnLabel": "Focus Area",
        "displayLabel": "Focus Area",
        "visible": true,
        "primaryDisplay": false
      }
    ]
  },
  "teamDataSource": "sheets",
  "gracePeriodDays": 30,
  "autoSync": { "enabled": false, "intervalHours": 24 },
  "lastSyncAt": "2026-03-27T06:00:00.000Z",
  "lastSyncStatus": "success",
  "lastSyncError": null,
  "_migratedFrom": "roster-sync-config.json"
}
```

**Notes:**
- `orgRoots` is required (at least one). Each entry needs `uid` and `displayName`. UIDs must match `/^[a-zA-Z0-9._-]+$/`.
- `googleSheetId`, `sheetNames`, `githubOrgs`, `gitlabGroups`, `gitlabInstances` are optional (default to `null` or `[]`).
- `gitlabInstances` is the preferred way to configure GitLab instances. Legacy `gitlabGroups` is auto-migrated to `gitlabInstances` on first load. Each instance has `label`, `baseUrl` (must start with `https://`), `tokenEnvVar` (name of env var holding the token), `groups` (array of group paths), and optional `excludeGroups` (array of group paths to skip when fetching contributions, e.g., mirror repositories).
- `teamStructure` replaces legacy `fieldMapping`/`customFields` via an in-memory migration on load.
- `customFields` supports up to 20 entries. At most one can have `primaryDisplay: true`.
- `gracePeriodDays` controls how long inactive people are retained before purging (default 30).
- `autoSync` controls the automatic sync scheduler (default disabled).
- `lastSyncAt`, `lastSyncStatus`, `lastSyncError` are auto-populated during sync runs.
- `teamDataSource` controls where team structure data lives: `"sheets"` (default, Google Sheets enrichment) or `"in-app"` (managed via the Team Structure Management UI). When `"in-app"`, Sheets Phase 2 enrichment is skipped during sync.
- `_migratedFrom` is set to `"roster-sync-config.json"` after one-time migration from the legacy config file. The old file is never deleted (rollback safety net).

## Sync Log — `data/team-data/sync-log.json`

Written after each consolidated sync run. Contains the result of the most recent sync.

```json
{
  "completedAt": "2026-03-27T06:00:12.345Z",
  "status": "success",
  "duration": 12345,
  "stats": {
    "totalPeople": 42,
    "active": 40,
    "inactive": 2,
    "newlyAdded": 3,
    "reactivated": 0,
    "changed": 5,
    "sheetsEnriched": 38,
    "githubInferred": 2,
    "gitlabInferred": 1
  },
  "coverage": { "github": 0.85, "gitlab": 0.78 }
}
```

**Notes:**
- On error, the log contains `status: "error"`, `message`, `duration`, and `completedAt` — no `stats` or `coverage`.
- Overwritten on each sync run (not appended).

## Module State — `data/modules-state.json`

Tracks which modules are enabled or disabled. Managed via `POST /api/admin/modules/:slug/enable` and `POST /api/admin/modules/:slug/disable`.

```json
{
  "team-tracker": true,
  "hello": false
}
```

**Notes:**
- Keys are module slugs, values are booleans.
- An empty object `{}` is valid — modules fall back to their `defaultEnabled` value from `module.json`.
- Created on first module enable/disable action; may not exist on fresh deployments.
- At startup, required dependencies are auto-enabled via `reconcileStartupState()`.

## Snapshots — `data/snapshots/{sanitized-teamKey}/{YYYY-MM-DD}.json`

Team key is sanitized: `::` becomes `--`, special chars become `_`. The filename date is the period end date.

```json
{
  "periodStart": "2026-01-01",
  "periodEnd": "2026-02-01",
  "generatedAt": "2026-03-26T15:19:47.360Z",
  "team": {
    "resolvedCount": 42,
    "resolvedPoints": 85,
    "avgCycleTimeDays": 4.2,
    "githubContributions": 350,
    "gitlabContributions": 120
  },
  "members": {
    "Alice Smith": {
      "resolvedCount": 10,
      "resolvedPoints": 25,
      "avgCycleTimeDays": 3.5,
      "githubContributions": 72,
      "gitlabContributions": 18,
      "hasGithub": true,
      "hasGitlab": true
    }
  }
}
```

## Jira Name Map — `data/jira-name-map.json`

```json
{
  "Alice Smith": {
    "accountId": "5e41b8c03df51b0c937390ec",
    "displayName": "Alice Smith"
  }
}
```

## People Registry — `data/team-data/registry.json`

The single source of truth for all people data. Built by the consolidated sync pipeline (`shared/server/roster-sync/consolidated-sync.js`) which combines LDAP traversal, Google Sheets enrichment, username inference, and lifecycle tracking.

```json
{
  "meta": {
    "generatedAt": "2026-03-27T06:00:00.000Z",
    "provider": "ipa",
    "orgRoots": ["jsmith"],
    "vp": { "name": "VP Name", "uid": "vpuid" }
  },
  "people": {
    "jsmith": {
      "uid": "jsmith",
      "name": "Jane Smith",
      "email": "jsmith@example.com",
      "title": "Engineering Manager",
      "managerUid": "vpuid",
      "orgRoot": "jsmith",
      "orgType": "engineering",
      "github": { "username": "janesmith", "source": "ldap" },
      "gitlab": { "username": "janesmith", "source": "ldap" },
      "status": "active",
      "firstSeenAt": "2026-01-01T00:00:00.000Z",
      "lastSeenAt": "2026-03-27T06:00:00.000Z",
      "inactiveSince": null,
      "jiraTeam": "Platform",
      "specialty": "backend",
      "teamIds": ["team_a1b2c3"],
      "_appFields": { "field_x1y2z3": "backend" }
    }
  }
}
```

**Notes:**
- `people` is a flat `{ uid: person }` map with structured `github`/`gitlab` fields and lifecycle tracking (`status`, `firstSeenAt`, `lastSeenAt`, `inactiveSince`).
- `orgType` is `"engineering"` (default) or `"auxiliary"` for non-engineering people (e.g., product managers, designers). Entries without `orgType` are treated as `"engineering"` for backward compatibility.
- `orgRoot` for auxiliary people uses the sentinel value `"_auxiliary"`. This keeps them out of the engineering org tree while satisfying the `orgRoot` field requirement.
- Auxiliary people are excluded from GitHub/GitLab coverage statistics (`computeCoverage()`) and from the legacy roster shape (`readRosterFull()` filters out the `_auxiliary` org bucket).
- `readRosterFull()` in `shared/server/roster.js` transforms this into the legacy `{ orgs: { key: { leader, members } } }` format for backward compatibility with `deriveRoster()` and downstream consumers.
- Leaders are identified by matching a person's `uid` against the configured `orgRoots[].uid` values.
- Enrichment fields from Google Sheets (`_teamGrouping`, `specialty`, `jiraTeam`, etc.) are stored as top-level fields on person records.
- `teamIds` is an array of team IDs (e.g., `["team_a1b2c3"]`) linking the person to in-app managed teams. Defaults to `[]`. Only used when `teamDataSource` is `"in-app"`.
- `_appFields` is an object mapping field definition IDs to values. Values are strings for single-value fields, or arrays of strings for multi-value fields (e.g., `{ "field_x1y2z3": "backend", "field_mv0001": ["Python", "Go"] }`). Stores person-level custom field values managed in-app. The `_` prefix ensures it is not overwritten by Sheets enrichment during sync.

**Derived roster API response (`GET /api/roster`):**
- When multiple org roots share the same explicitly-configured `displayName` in config, `deriveRoster()` merges them into a single org entry.
- The merged org's `key` is the alphabetically-first root UID among the merged roots.
- Merged orgs include a `mergedKeys` array (sorted alphabetically) listing all root UIDs that were combined.
- Non-merged orgs do not have a `mergedKeys` field.

## Allowlist — `data/allowlist.json`

```json
["user1@example.com", "user2@example.com"]
```

## Teams — `data/team-data/teams.json`

Stores all in-app managed teams. Created when `teamDataSource` is set to `"in-app"` and teams are created via the Team Structure Management UI or migration.

```json
{
  "teams": {
    "team_a1b2c3": {
      "id": "team_a1b2c3",
      "name": "Platform",
      "orgKey": "achen",
      "createdAt": "2026-01-01T00:00:00.000Z",
      "createdBy": "admin@example.com",
      "description": "Owns the **core platform services** and developer experience.",
      "metadata": {
        "field_g7h8i9": "Pat Manager"
      },
      "boards": [
        { "url": "https://redhat.atlassian.net/jira/software/c/projects/RHOAIENG/boards/1103", "name": "RHOAIENG - Platform" },
        { "url": "https://redhat.atlassian.net/jira/software/c/projects/RHOAIENG/boards/1200", "name": "" }
      ]
    }
  }
}
```

**Notes:**
- `teams` is a `{ teamId: team }` map.
- Team IDs follow the pattern `team_` + 6 hex characters (e.g., `team_a1b2c3`), generated via `crypto.randomBytes(3)`.
- `orgKey` links the team to an org root UID.
- `description` is an optional Markdown string (max 2000 chars) describing the team's mission or scope. `null` when not set.
- `metadata` stores team-level custom field values, keyed by field definition ID. Empty object `{}` when no team fields are set.
- `createdBy` is the email of the user who created the team.
- `boards` is an array of `{ url, name }` objects representing user-managed Jira board links. `url` is required (non-empty string), `name` is optional (empty string means no display name set). Defaults to `[]` on new teams. Populated during Sheets-to-In-App migration from `teams-metadata.json` board data.

**Note:** Sprint tracking boards (`sprint-data/teams.json`) and team record boards (`team-data/teams.json[].boards`) are separate data stores with different lifecycles. Sprint tracking boards are auto-discovered from Jira and include sprint-specific metadata (filters, staleness). Team record boards are user-managed URLs. A future enhancement may link these two systems.

## Allocation Data — `data/allocation/`

Sprint allocation data is stored under `data/allocation/` with an `allocation/` storage prefix. Key files:

- `allocation/sprints/{sprintId}.json` — Per-sprint issue classification data
- `allocation/summaries/{teamKey}.json` — Aggregated team allocation summary
- `allocation/org/{orgKey}.json` — Org-level allocation summary

Sprint data files include a `strategyId` field that records which allocation strategy was used for classification. When the strategy changes (different `id` in `platform/allocation-strategy/manifest.json`), cached closed sprint data is invalidated and re-classified on next refresh.

```json
{
  "sprintId": 12345,
  "sprintName": "Sprint 42",
  "strategyId": "ai-eng-40-40-20",
  "summary": {
    "totalPoints": 100,
    "totalCount": 20,
    "buckets": {
      "tech-debt-quality": { "points": 40, "count": 8, "completedPoints": 30, "completedCount": 6 },
      "new-features": { "points": 40, "count": 8, "completedPoints": 35, "completedCount": 7 },
      "uncategorized": { "points": 20, "count": 4, "completedPoints": 10, "completedCount": 2 }
    }
  }
}
```

Bucket keys are dynamic — they come from the active allocation strategy's `categories[].key` values plus a built-in `uncategorized` key. When no allocation strategy is configured (`platform/allocation-strategy/` absent), allocation features are hidden and no data is written.

## Field Definitions — `data/team-data/field-definitions.json`

Stores custom field definitions for person-level and team-level fields. Created when `teamDataSource` is set to `"in-app"` and fields are defined via the Field Definitions UI or migration.

```json
{
  "personFields": [
    {
      "id": "field_x1y2z3",
      "label": "Focus Area",
      "type": "free-text",
      "multiValue": false,
      "required": false,
      "visible": true,
      "primaryDisplay": true,
      "allowedValues": null,
      "optionsRef": null,
      "deleted": false,
      "order": 0,
      "createdAt": "2026-01-01T00:00:00.000Z",
      "createdBy": "admin@example.com"
    }
  ],
  "teamFields": [
    {
      "id": "field_g7h8i9",
      "label": "Product Manager",
      "type": "person-reference-linked",
      "multiValue": false,
      "required": false,
      "visible": true,
      "primaryDisplay": false,
      "allowedValues": null,
      "optionsRef": null,
      "deleted": false,
      "order": 0,
      "createdAt": "2026-01-01T00:00:00.000Z",
      "createdBy": "admin@example.com"
    }
  ]
}
```

**Notes:**
- `personFields` and `teamFields` are arrays sorted by `order`.
- Field IDs follow the pattern `field_` + 6 hex characters (e.g., `field_x1y2z3`).
- `type` is one of: `"free-text"`, `"constrained"`, `"person-reference-linked"`.
- `multiValue` is a boolean. When `true`, the field accepts an array of values. Valid for all field types (`constrained`, `free-text`, `person-reference-linked`). Defaults to `false`.
- `deleted` supports soft-delete — deleted fields are hidden from the UI but values are preserved.
- `allowedValues` is an array of strings for `constrained` fields (the set of selectable options), or `null` for other field types. Maximum 100 items, each up to 200 characters. When `optionsRef` is set, `allowedValues` is `null` in storage and resolved at runtime from the referenced field option set.
- `optionsRef` is an optional string referencing a named field option set (e.g., `"components"`). When set, the field's allowed values are sourced dynamically from `data/team-data/field-options/<optionsRef>.json` instead of from the static `allowedValues` array. The `GET /structure/field-definitions` API response resolves `optionsRef` fields by injecting the option values into `allowedValues` (with a `_resolvedFromOptions: true` flag). Defaults to `null`.
- At most one person field can have `primaryDisplay: true`.

## Field Options — `data/team-data/field-options/<name>.json`

Each field option set is a separate JSON file, identified by name. Used by field definitions with `optionsRef` to source allowed values dynamically.

```json
{
  "name": "components",
  "label": "Components",
  "values": [
    "Data Pipelines",
    "Infrastructure Services",
    "ML Models",
    "Platform Core",
    "Platform Dashboard"
  ],
  "updatedAt": "2026-04-29T12:00:00Z",
  "updatedBy": "admin@example.com",
  "migrationDone": true,
  "migratedAt": "2026-04-29T12:00:00Z",
  "migratedBy": "admin@example.com"
}
```

**Notes:**
- `name` is the stable identifier referenced by `optionsRef` on field definitions (e.g., `"components"`).
- `label` is the human-readable name shown in the Manage UI.
- `values` is an ordered array of valid entries. Maximum 500 items, each up to 200 characters. Values are deduplicated and sorted alphabetically on write.
- `updatedAt` and `updatedBy` track the last modification.
- `migrationDone`, `migratedAt`, `migratedBy` are set by the component model migration to prevent re-running. Only present on the "components" option set after migration.

## Field Exceptions — `data/team-data/field-exceptions.json`

Per-field exceptions that exclude specific fields from completeness checks for individual people or teams. Centrally managed — expected volume is low (tens to hundreds).

```json
{
  "version": 1,
  "exceptions": [
    {
      "id": "fex_a1b2c3d4",
      "entityType": "person",
      "entityId": "jsmith",
      "fieldId": "field_dept_id",
      "reason": "Contractor — department not applicable",
      "createdAt": "2026-05-20T14:00:00.000Z",
      "createdBy": "admin@example.com"
    },
    {
      "id": "fex_i9j0k1l2",
      "entityType": "team",
      "entityId": "team_def456",
      "fieldId": "__boards__",
      "reason": "Infrastructure team — no Jira boards",
      "createdAt": "2026-05-20T16:00:00.000Z",
      "createdBy": "admin@example.com"
    }
  ]
}
```

**Notes:**
- `id` format: `fex_` prefix + 8 hex chars.
- `entityType` is `"person"` or `"team"`.
- `entityId` is a person UID (registry key) or team ID.
- `fieldId` references a field from `field-definitions.json`, or the reserved sentinel `__boards__` (valid only with `entityType: "team"`) for teams that intentionally have no Jira boards.
- Uniqueness: one exception per `(entityType, entityId, fieldId)` tuple. Duplicate creates update the reason (upsert).
- If the file does not exist, the system treats it as zero exceptions.
- Excepted fields are excluded from completeness counts in the message provider and Data Quality/Manager Dashboard UIs, but remain visible with an "Exception" badge.

## Audit Log — `data/audit-log.json`

Append-only log of team structure management actions. Entries are added by team, field, and migration operations.

```json
{
  "entries": [
    {
      "id": "evt_demo0001",
      "timestamp": "2026-01-15T10:00:00.000Z",
      "actor": "admin@example.com",
      "action": "team.create",
      "entityType": "team",
      "entityId": "team_a1b2c3",
      "entityLabel": "Platform",
      "field": null,
      "oldValue": null,
      "newValue": null,
      "detail": "Created team \"Platform\" in org achen"
    }
  ],
  "maxEntries": 10000
}
```

**Notes:**
- `entries` is ordered newest-first (prepended). Capped at `maxEntries` (10,000) — oldest entries are trimmed.
- `action` values include: `team.create`, `team.rename`, `team.delete`, `team.boards.update`, `person.team.assign`, `person.team.unassign`, `person.fields.update`, `team.fields.update`, `field.create`, `field.update`, `field.delete`, `field.reorder`, `migration.sheets_to_inapp`, `field-options.add`, `field-options.replace`, `field-options.remove`, `migration.field-to-options`, `field-exception.create`, `field-exception.update`, `field-exception.remove`.
- `entityType` is one of: `"team"`, `"person"`, `"field"`, `"system"`, `"field-options"`, `"field-exception"`, `"migration"`.
- `field`, `oldValue`, `newValue` are used for change-tracking (e.g., rename, field value updates). `null` when not applicable.
- `detail` is a human-readable summary of the action.

---

## AI Impact — RFE Data (`data/ai-impact/rfe-data.json`)

Cached RFE issues fetched from Jira. The module's primary data file.

```json
{
  "fetchedAt": "2026-03-30T12:00:00Z",
  "issues": [
    {
      "key": "RHAIRFE-1234",
      "summary": "Implement real-time collaboration features",
      "status": "In Progress",
      "priority": "High",
      "created": "2026-03-25T10:00:00Z",
      "createdLabelDate": "2026-03-26T14:30:00.000+0000",
      "revisedLabelDate": "2026-03-27T09:15:00.000+0000",
      "creator": "schen",
      "creatorDisplayName": "Sarah Chen",
      "jiraAssignee": "Sarah Chen",
      "components": ["Platform Core", "ML Models"],
      "labels": ["rfe-creator-auto-created", "rfe-creator-auto-revised", "customer-request"],
      "aiInvolvement": "both",
      "linkedFeature": {
        "key": "RHAISTRAT-567",
        "summary": "Strat: Real-time collaboration",
        "status": "In Progress",
        "fixVersions": ["RHOAI 2.16"]
      }
    }
  ]
}
```

**Notes:**
- `jiraAssignee` is the Jira assignee's display name, or `null` when unassigned. Used by the PRD Review Assignee filter.
- `aiInvolvement` is one of: `"both"`, `"created"`, `"revised"`, `"none"` — derived from exact label matching at fetch time
- `createdLabelDate`: ISO timestamp of the most recent changelog addition of the created label. Set only when `aiInvolvement` is `"created"` or `"both"`. Falls back to `created` if the label was present since issue creation (no changelog entry). `null` when the created label is not present.
- `revisedLabelDate`: ISO timestamp of the most recent changelog addition of the revised label. Same logic as `createdLabelDate`. `null` when the revised label is not present.
- `needsAttentionSince`: ISO timestamp of the most recent changelog addition of `rfe-creator-needs-attention`. Falls back to `created` when the label is present but has no changelog entry. `null` when the label is not currently on the issue. Used by the frontend to calculate how long an item has been in a needs-revision or passed-with-caveats state, independent of pipeline run frequency.
- `rubricPassSince`: ISO timestamp of the most recent changelog addition of `rfe-creator-autofix-rubric-pass`. Falls back to `created` when the label is present but has no changelog entry. `null` when the label is not currently on the issue. Used by the frontend to calculate how long an item has been in a ready-to-advance or queued-for-pipeline state.
- `components` is an array of Jira component names (strings). Empty array if the issue has no components.
- `linkedFeature` is resolved from Jira issue links (type = "Cloners", outward to RHAISTRAT project). Can be `null` if no link exists.
- `labels` is the raw Jira label array, preserved for reference

## AI Impact — RFE Metrics API Response (`GET /api/modules/ai-impact/rfe-data`)

The `/rfe-data` endpoint returns computed metrics alongside the cached issue list. The `pipelineFriction` object surfaces friction signals from Jira pipeline labels that are already present on every issue.

```json
{
  "pipelineFriction": {
    "needsAttentionPct": 18,
    "needsAttentionChange": 3,
    "needsAttentionTrend": "worsening",
    "feasibilityBlockedPct": 9,
    "feasibilityBlockedChange": -2,
    "feasibilityBlockedTrend": "improving"
  }
}
```

**Fields:**
- `needsAttentionPct`: % of AI-touched RFEs in the selected window with label `rfe-creator-needs-attention`
- `needsAttentionChange`: percentage-point change vs the prior period (positive = more friction)
- `needsAttentionTrend`: `"improving"` | `"stable"` | `"worsening"` — based on `trendThresholdPp` config (default 2pp); lower is improving for friction metrics
- `feasibilityBlockedPct`: % of AI-touched RFEs with `rfe-creator-feasibility-fail` **or** `rfe-creator-feasibility-unknown` (each issue counted once)
- `feasibilityBlockedChange`: pp change vs prior period
- `feasibilityBlockedTrend`: same trend classification as above

**Denominator:** AI-touched RFEs only (`aiInvolvement !== 'none'`), filtered by `issue.created` within the time window. Manual RFEs the pipeline never processed are excluded.

**UI:** `needsAttentionPct` / `needsAttentionChange` render as sub-text under the "Created with AI" tile; `feasibilityBlockedPct` / `feasibilityBlockedChange` under "Revised with AI".

## AI Impact — Assessments (`data/ai-impact/assessments.json`)

Quality assessment data pushed from the rfe-quality-dashboard CI pipeline. Stores the latest assessment and score history for each RFE.

```json
{
  "lastSyncedAt": "2026-04-19T12:00:00Z",
  "totalAssessed": 1630,
  "assessments": {
    "RHAIRFE-123": {
      "latest": {
        "rubricVersion": "v2",
        "scores": { "what": 2, "why": 2, "userFacing": 1, "rightSized": 2, "testability": 2 },
        "total": 9,
        "passFail": "PASS",
        "antiPatterns": ["WHY Void"],
        "criterionNotes": {
          "what": "...", "why": "...", "userFacing": "...", "rightSized": "...", "testability": "..."
        },
        "verdict": "One-sentence summary.",
        "feedback": "Actionable markdown.",
        "assessedAt": "2026-04-19T12:00:00Z"
      },
      "history": [
        {
          "rubricVersion": "v1",
          "total": 5,
          "passFail": "FAIL",
          "scores": { "what": 1, "why": 0, "how": 1, "task": 1, "size": 2 },
          "assessedAt": "2026-04-12T12:00:00Z"
        }
      ]
    }
  }
}
```

**Notes:**
- `latest` contains the full assessment (scores, notes, verdict, feedback). Used by list, detail, and chart views.
- `history` contains prior assessments with a trimmed payload (only `rubricVersion`, `scores`, `total`, `passFail`, `assessedAt`). Full notes are only kept in `latest` to control file size.
- History is sorted newest-first, capped at 20 entries per RFE (`MAX_HISTORY`). When the cap is reached, only entries newer than the oldest existing entry are accepted; older entries are discarded without insertion.
- `lastSyncedAt` and `totalAssessed` are updated on every write (PUT single or POST bulk).
- `rubricVersion`: `"v1"` (legacy) or `"v2"` (current). Defaults to `"v1"` when absent (pre-versioning entries). Each review is rendered under its own rubric.
- `scores`: each criterion is an integer 0-2; `total` is the sum (0-10). Criterion keys depend on `rubricVersion`:
  - **v1** (legacy): `what`, `why`, `how`, `task`, `size`
  - **v2** (current): `what`, `why`, `userFacing`, `rightSized`, `testability`
- The aggregate "Criteria Performance" chart is computed over v2 reviews only; v1 reviews still display individually under their own rubric.
- `passFail` is `"PASS"` or `"FAIL"` (enum only; no server-side threshold validation).
- Upsert is idempotent: if `latest.assessedAt` matches the incoming `assessedAt`, the write is skipped and the endpoint returns `"unchanged"`.
- The file is written atomically (write-to-temp-then-rename) to prevent corruption from mid-write crashes.
- On DELETE, the file is written as `{ "lastSyncedAt": null, "totalAssessed": 0, "assessments": {} }` (never `null`).

## AI Impact — Features (`data/ai-impact/features.json`) — DEPRECATED

> **Deprecated.** Feature review data is now stored in the unified releases
> execution store at `data/releases/execution/features/{KEY}.json` under the
> `aiReview` namespace. See [Releases — Execution Feature Detail](#releases--execution-feature-detail-datareleasesexecutionfeatureskeysjson)
> for the current schema. This legacy file is kept only as a migration source
> and demo-mode fallback.

Feature review data pushed from the strat creator pipeline. Stores the latest review and score history for each RHAISTRAT feature.

```json
{
  "lastSyncedAt": "2026-04-20T06:00:00Z",
  "totalFeatures": 75,
  "features": {
    "RHAISTRAT-1168": {
      "latest": {
        "key": "RHAISTRAT-1168",
        "title": "GPU-as-a-Service Observability",
        "sourceRfe": "RHAIRFE-262",
        "priority": "Major",
        "status": "Refined",
        "size": "L",
        "recommendation": "approve",
        "needsAttention": false,
        "humanReviewStatus": "approved",
        "scores": { "feasibility": 2, "testability": 1, "scope": 2, "architecture": 2, "total": 7 },
        "reviewers": { "feasibility": "approve", "testability": "revise", "scope": "approve", "architecture": "approve" },
        "components": ["Platform Core"],
        "labels": ["strat-creator-auto-created", "tech-reviewed"],
        "runId": "20260419-013035",
        "runTimestamp": "2026-04-19T01:30:35Z",
        "reviewedAt": "2026-04-19T01:30:35Z"
      },
      "history": [
        {
          "scores": { "feasibility": 1, "testability": 1, "scope": 2, "architecture": 1, "total": 5 },
          "recommendation": "revise",
          "needsAttention": true,
          "humanReviewStatus": "awaiting-review",
          "reviewedAt": "2026-04-12T01:30:00Z"
        }
      ]
    }
  }
}
```

**Notes:**
- `latest` contains the full feature review (scores, reviewers, labels, etc.). Used by list, detail, and chart views.
- `history` contains prior reviews with a trimmed payload (only `scores`, `recommendation`, `needsAttention`, `humanReviewStatus`, `reviewedAt`). Full labels and reviewers are only kept in `latest` to control file size.
- History is sorted newest-first, capped at 20 entries per feature (`MAX_HISTORY`).
- `lastSyncedAt` and `totalFeatures` are updated on every write (PUT single or POST bulk).
- `scores`: each dimension (`feasibility`, `testability`, `scope`, `architecture`) is an integer 0-2. `total` is the sum (0-8).
- `recommendation` is one of `"approve"`, `"revise"`, `"reject"`.
- `humanReviewStatus` is derived from `labels`: `"approved"` if labels contain `strat-creator-human-sign-off`, `"needs-review"` if `strat-creator-needs-attention`, otherwise `"awaiting-review"`.
- `components` is an array of Jira component names (strings). Empty array if the feature has no components.
- The API accepts both camelCase and snake_case field names (from `summary.json` pipeline output). Normalization happens in validation.
- Upsert is idempotent: if `latest.reviewedAt` matches the incoming `reviewedAt`, the write is skipped and returns `"unchanged"`.
- The file is written atomically (write-to-temp-then-rename) to prevent corruption.
- On DELETE, the file is written as `{ "lastSyncedAt": null, "totalFeatures": 0, "features": {} }`.

## AI Impact — Config (`data/ai-impact/config.json`)

Admin-configurable settings for the AI Impact module.

```json
{
  "jiraProject": "RHAIRFE",
  "linkedProject": "RHAISTRAT",
  "createdLabel": "rfe-creator-auto-created",
  "revisedLabel": "rfe-creator-auto-revised",
  "testExclusionLabel": "rfe-creator-skill-testing",
  "linkTypeName": "Cloners",
  "excludedStatuses": ["Closed"],
  "lookbackMonths": 12,
  "trendThresholdPp": 2
}
```

**Notes:**
- All string fields are validated against JQL injection (no quotes, parens, semicolons, backslashes)
- `lookbackMonths` must be an integer between 1 and 120
- `trendThresholdPp` is the percentage-point threshold for classifying trends as "growing" or "declining" (0-50)
- Defaults are used when no config file exists

## Releases — Registry milestones (`data/projects/{projectId}/releases/registry.json`)

Each release in the registry's `data.releases[]` carries Jira-sourced dates in
`milestones` (`ga`, `releaseStart`; legacy publications may use `planningFreeze`
for release start) and, for projects whose profile configures
`releasePolicy.estimatedMilestones`, a separate `estimatedMilestones` object:

```json
"estimatedMilestones": {
  "planFreeze": { "date": "2026-11-28", "basis": "releaseStart-1d", "anchor": "releaseStart", "offsetDays": -1 },
  "codeFreeze": { "date": "2026-12-19", "basis": "ga-7d", "anchor": "ga", "offsetDays": -7 }
}
```

- Keys are `planFreeze`, `featureFreeze` and `codeFreeze`. Unconfigured projects omit the
  object; configured projects publish it for every release, empty when no estimate applies
  (archived or released releases, or a missing anchor date).
- A sourced `milestones.<key>` always takes precedence over an estimate for the same key.
  `planningFreeze` is release start, never Plan Freeze.
- Releases → Schedule marks estimated dates with an "Est." label, dashed styling and the
  rule as a tooltip (for example "Estimated: GA − 7d").

## Releases — Delivery Config (`data/releases/delivery/config.json`)

Admin-configurable settings for the Releases module delivery domain (formerly Release Analysis).

```json
{
  "projectKeys": ["RHOAIENG"],
  "storyPointsField": "customfield_10028",
  "featureWeightField": "",
  "baselineDays": 180,
  "baselineMode": "p90",
  "riskIssuesPerDayGreen": 1,
  "riskIssuesPerDayYellow": 10,
  "productPagesReleasesUrl": "",
  "productPagesProductShortnames": ["rhoai", "rhelai"],
  "productPagesBaseUrl": "https://productpages.redhat.com",
  "productPagesTokenUrl": "https://auth.redhat.com/auth/realms/EmployeeIDP/protocol/openid-connect/token",
  "jiraAllProjects": false,
  "targetVersionField": "customfield_10855",
  "targetVersionJqlFragment": ""
}
```

**Notes:**
- `productPagesProductShortnames` is an array of Product Pages product shortnames to track. When non-empty, overrides `productPagesReleasesUrl`.
- `productPagesBaseUrl` defaults to `https://productpages.redhat.com`. Override for non-standard instances.
- `productPagesTokenUrl` defaults to the Red Hat SSO token endpoint. Override for non-standard SSO.
- Credentials (`PRODUCT_PAGES_CLIENT_ID`, `PRODUCT_PAGES_CLIENT_SECRET`, `PRODUCT_PAGES_TOKEN`) are env-var-only and not stored in config.

---

## Releases — Quality Versions (`data/releases/delivery/quality/versions.json`)

All fix versions with release dates from tracked projects (RHOAIENG, AIPCC, RHAIENG, INFERENG).

```json
[
  {
    "name": "rhoai-3.3",
    "releaseDate": "2026-03-15",
    "project": "RHOAIENG",
    "released": true
  }
]
```

**Fields:**
- `name` (string): Version name from Jira fix version
- `releaseDate` (string): ISO date (YYYY-MM-DD) when version was released
- `project` (string): Jira project key
- `released` (boolean): Whether version is marked as released in Jira

---

## Releases — Quality Bugs (`data/releases/delivery/quality/bugs-{PROJECT}.json`)

Blocker/Critical/Major bugs with affected versions, per project. Only bugs created >= version release date (post-release discovery).

```json
[
  {
    "key": "RHOAIENG-15234",
    "summary": "Dashboard fails to load when multiple models are deployed",
    "priority": "Critical",
    "status": "Closed",
    "affectedVersions": ["rhoai-3.3"],
    "components": ["Dashboard"],
    "created": "2026-03-20T10:15:00.000Z",
    "resolved": "2026-03-22T14:30:00.000Z",
    "releaseDate": "2026-03-15"
  }
]
```

**Fields:**
- `key` (string): Jira issue key
- `summary` (string): Issue summary
- `priority` (string): Priority name (Blocker, Critical, or Major)
- `status` (string): Current Jira status
- `affectedVersions` (string[]): Array of version names this bug affects
- `components` (string[]): Array of component names
- `created` (string): ISO timestamp when bug was filed
- `resolved` (string | null): ISO timestamp when bug was resolved, or null if open
- `releaseDate` (string): Earliest release date among affected versions (for filtering)

**Files:**
- `bugs-RHOAIENG.json`
- `bugs-AIPCC.json`
- `bugs-RHAIENG.json`
- `bugs-INFERENG.json`

---

## Releases — Quality Components (API Response)

**Note:** Components are computed dynamically from bug files by the `GET /api/modules/releases/delivery/quality/components` endpoint. No stored `components.json` file exists.

The API response format:

```json
[
  { "name": "Dashboard", "count": 45 },
  { "name": "Data Science Pipelines", "count": 32 },
  { "name": "Model Serving", "count": 28 }
]
```

**Fields:**
- `name` (string): Component name
- `count` (number): Number of bugs affecting this component
- Sorted by count descending

---

## API Tokens — `data/api-tokens.json`

Stores hashed API tokens for bearer-token authentication. Created on first token creation.

```json
{
  "tokens": [
    {
      "id": "uuid-v4",
      "name": "My CI script",
      "tokenHash": "sha256-hex-of-full-token",
      "tokenPrefix": "tt_a1b2c3d4",
      "ownerEmail": "user@redhat.com",
      "scopes": ["roster:read", "metrics:read"],
      "createdAt": "2026-04-03T12:00:00Z",
      "expiresAt": "2026-07-03T12:00:00Z",
      "lastUsedAt": "2026-04-03T14:30:00Z"
    }
  ]
}
```

**Notes:**
- Raw tokens are never stored — only SHA-256 hashes.
- `tokenPrefix` stores the first 11 characters (e.g., `tt_a1b2c3d4`) for identification.
- `scopes` controls which API endpoints the token can access. Values: an array of scope strings (e.g., `["roster:read", "metrics:write"]`), `["*"]` for wildcard full access, `[]` for no access (except `tokens:manage`), or `null` for legacy full access. Legacy tokens without a `scopes` field are treated as `null` (full access). `tokens:manage` is always implicitly granted.
- `expiresAt` is `null` for non-expiring tokens.
- `lastUsedAt` is `null` until first use, then updated (throttled to once per 60 seconds).

---

## Releases — Execution Index (`data/releases/execution/index.json`)

Derived summary index of all features in the unified feature store. Rebuilt automatically after each feature write batch (pipeline ingest, Jira sync, or discovery).

```json
{
  "fetchedAt": "2026-04-08T06:00:00Z",
  "schemaVersion": "v2",
  "featureCount": 42,
  "features": [
    {
      "key": "RHAISTRAT-123",
      "summary": "Implement model serving autoscaling",
      "status": "In Progress",
      "statusCategory": "In Progress",
      "priority": "Normal",
      "assignee": "Alice Smith",
      "fixVersions": ["RHOAI 2.16", "RHOAI 2.17"],
      "labels": ["core"],
      "completionPct": 75,
      "epicCount": 5,
      "issueCount": 30,
      "blockerCount": 1,
      "health": "GREEN",
      "executionIssueCount": 22,
      "doneExecutionIssueCount": 15,
      "executionState": "in-progress",
      "executionCoverage": "available",
      "executionCoverageReason": null,
      "effectiveExecutionIssueCount": 20,
      "effectiveDoneExecutionIssueCount": 15,
      "effectiveExecutionState": "in-progress",
      "effectiveExecutionCoverage": "available",
      "effectiveExecutionCoverageReason": null,
      "preparationReadiness": "ready",
      "lastUpdated": "2026-06-01T00:00:00Z",
      "targetVersions": ["3.5"],
      "pm": "Product Manager",
      "architect": "Architect Name",
      "parentKey": "RHAISTRAT-100",
      "colorStatus": "Green",
      "ownerStatusColor": "Green",
      "team": "Model Serving",
      "components": ["API", "Dashboard"],
      "epicReleaseVersions": ["3.4", "3.5"],
      "workflowLabelSources": [
        { "epicKey": "RHAISTRAT-125", "labels": ["design-approved"], "fixVersions": ["3.5"], "components": ["Dashboard"] }
      ],
      "uiEvidence": {
        "status": "in-progress",
        "conflict": false,
        "scopes": [
          { "fixVersions": ["3.4"], "components": ["Dashboard"], "status": "completed", "conflict": false, "sourceKeys": ["RHAISTRAT-124"] }
        ],
        "sources": [
          { "epicKey": "RHAISTRAT-124", "epicType": "ui-impl", "fixVersions": ["3.4"], "components": ["Dashboard"], "localStatus": "completed", "stageLabels": ["ui-completed"], "routingLabels": [] }
        ]
      },
      "uxEvidence": { "status": "unknown", "conflict": false, "scopes": [], "sources": [] }
    }
  ]
}
```

**Notes:**
- `assignee` is a string in the index (flattened from the detail object shape)
- `assigneeAccountId` is the Jira assignee's `accountId`, or `null` when unassigned or when the source did not
  publish one. It is the only key the Feature List's Team filter (the assignee's team) joins on: the consumer reads
  the project roster (`sources/roster/registry.json`, via the roster read model) at view time and maps the
  assignee's active team memberships. The result is the assignee's membership, never Feature ownership or the
  Jira Team field. An assigned Feature with no `assigneeAccountId` (older publications) matches no team option
  and is neither Unassigned nor Not in Roster. Not in Roster applies only against a successfully loaded roster.
- `colorStatus` and `ownerStatusColor` are identical (backward compat alias)
- `pm` is flattened to a string from the detail object shape
- `team` and `components` are Jira-sourced fields surfaced in the index for filtering
- Metrics fields (`completionPct`, `epicCount`, etc.) are derived from the detail `metrics` object
- `executionIssueCount`, `doneExecutionIssueCount`, `executionState`, `executionCoverage`,
  `executionCoverageReason`, and `preparationReadiness` are pipeline-owned and copied verbatim from
  the same-named fields under the detail `metrics` object (see below); `executionIssueCount`/
  `doneExecutionIssueCount`/`executionState`/`executionCoverageReason` preserve `null` distinctly
  from `0`/`false`/an empty value. A feature file predating this contract (missing these keys under
  `metrics`) renders as unavailable: `executionIssueCount`, `doneExecutionIssueCount`,
  `executionState`, and `executionCoverageReason` default to `null`, `executionCoverage` defaults
  to `"insufficient-data"`, and `preparationReadiness` defaults to `"unknown"` — never a fabricated
  `"empty"` or a legacy-progress fallback
- `executionCoverageReason` explains a non-`"available"` `executionCoverage`: one of `"no-epics"`,
  `"preparation-only"`, `"epics-without-issue-detail"`, `"data-unavailable"`, or `null` when
  `executionCoverage` is `"available"`. Consumers must render a missing or unrecognized value the
  same as `"data-unavailable"` (a generic "Execution data unavailable" caption) — never infer a
  reason from `epicCount`/`issueCount`.
- `effectiveExecutionIssueCount`, `effectiveDoneExecutionIssueCount`, `effectiveExecutionState`,
  `effectiveExecutionCoverage`, and `effectiveExecutionCoverageReason` mirror the raw fields above,
  crediting an Epic classified `completedViaStatus` (closed, any resolution) as fully done regardless
  of its children. Consumers should treat `effective*` as the primary source for progress
  bars/lanes/summaries, falling back to the same-named raw field only when the `effective*` key is
  **absent from the object entirely** (a payload predating this contract) — an explicit `null` on a
  present key is real insufficient-data, not a signal to fall back. A `complete`
  `effectiveExecutionState` renders as 100% from the state itself, never from a `done/total`
  division — a completedViaStatus Epic with zero children legitimately has
  `effectiveExecutionIssueCount: 0` / `effectiveDoneExecutionIssueCount: 0` at `"complete"`.
- `jiraChildProgress` is a separate, optional Jira-only rollup emitted when the project profile
  configures `execution.metrics.jiraChildren.featureProgress`. It follows Feature → parented Epic →
  direct child and counts only the configured child issue types. The object has
  `source: "jira-child-status-rollup"`, `state` (`supported`, `empty`, `unavailable`, or `inapplicable`), `coverage`
  (`complete`, `partial`, `unavailable`, or `inapplicable`), `issueCount`, `knownStatusIssueCount`, `statusCounts`
  (`done`, `inProgress`, `toDo`, `unknown`), and an optional `reason`. Consumers may show a Done ratio
  only when `state` is `supported`, `coverage` is `complete`, and `issueCount` is positive. It reports
  Jira child status; it must not populate `execution*` metrics or be presented as pipeline success,
  Feature completion, or release readiness. The same object is copied into the matching Feature Detail.
- `workStatus` is an optional `{ source: "jira-feature-status", state }` emitted for Jira-backed
  (non-legacy-store) projects, derived only from the Feature's own Jira `status` / `statusCategory`.
  `state` is `not-started`, `in-progress`, `done`, `unknown`, or `inactive`; `inactive` applies to
  statuses listed in the profile's `execution.workStatus.inactiveStatuses` (Flight Control: `Backlog`) and
  is never changed by Epic or Story activity. The real `status` is always preserved (`Backlog`, `New`
  and `To Do` stay distinct). When present, the Feature List lanes and filter follow `workStatus` and
  `jiraChildProgress` is shown only as supporting progress; when absent, consumers keep the existing
  lanes. The list API returns the profile's configured statuses as `workStatusProfile.inactiveStatuses`;
  the `inactive` lane and filter option read `Backlog` when that list is exactly `["Backlog"]` and
  `Inactive` otherwise. It is independent of `preparationReadiness` and of release attribution, and it is not a health model.
- `resolution` is the raw Jira resolution `{ id, name }`, or `null` when unresolved, on every Feature index
  row and detail from both producers. It is display evidence only: it never changes `status`, `workStatus`,
  lane placement or progress (OSAC keeps its Epic `completedViaStatus` semantics and Complete lane).
- `terminalOutcome` is an optional `{ source: "jira-resolution", state }` emitted only for projects whose profile
  sets `execution.workStatus.terminalOutcomes` (`{ completed: [...], nonDelivery: [...] }`; Flight Control:
  `Done` completed, `Won't Do`/`Duplicate`/`Obsolete`/`Not a Bug` non-delivery). It is `null` unless the Feature's
  `workStatus.state` is `done`, then `completed`, `non-delivery`, or `unknown` (a missing or unlisted resolution is
  never treated as completion). When the list API returns `terminalOutcomeProfile` (the profile's policy), the
  Feature List places only `completed` Features in Done, a Feature with `non-delivery` in a collapsed "Closed
  without delivery" section, and everything else (including a missing `terminalOutcome`, as on an older
  publication) in "Closed, outcome unknown". Without the policy (OSAC) Done placement is unchanged. The list API
  applies the producer's policy validation (both lists present, at least one resolution, lists disjoint); an invalid
  policy returns `state: "unavailable"`, `reason: "invalid-terminal-outcome-profile"` and no Features.
- The list API also returns `closedFeatureVisibility` from the profile's `execution.inventory.closedFeatureVisibility`:
  `release-scoped` (default) lists a Closed Feature only when a selected Release matches it; `all` lists every
  Closed Feature when no Release is selected (including versionless ones) while a selected Release still constrains them.
- `readinessEvidence` is an optional object emitted (index row and detail) by Jira-backed projects whose
  profile configures `execution.readiness.policy: "pr-status-evidence"`; legacy-store rows such as OSAC's
  carry none and keep their existing readiness wording. It supports `preparationReadiness` and holds
  `requiredStatusFields` (e.g. `["designPrStatus"]`), `statuses`, `lookup` (`complete` | `unavailable`) with
  `lookupReason`, `designPr` (governing PR: `number`, `url`, `status` `Merged` | `Open` | `Closed`, `draft`,
  `reviewStatus`, `createdAt`, `updatedAt`, `mergedAt`) or `null`, `designPrs` (every matched Design PR), and
  `approvalTiming`. `preparationReadiness` is `ready` only when every required status is `Merged`; an open or
  approved-but-unmerged PR is `pending`; no verified PR, or an unavailable evidence source, is `unknown`
  (`lookup: "unavailable"` means the PR was not searched, not that none exists). `approvalTiming` is
  informational, present only for a merged Design PR, and is `on-time` / `late` only when the release start is
  recorded; it never changes `preparationReadiness`, `workStatus`, or health.
- `epicReleaseVersions` is the sorted union of `fixVersions` across a Feature's child Epics,
  pipeline-owned and copied verbatim from the collector's index output. Always present (possibly
  `[]`), and deliberately kept separate from the Feature's own `fixVersions` — a release filter needs
  both to reveal a Closed Feature whose only release signal lives on a child Epic (see "Bounded Closed
  Feature coverage" below) without implying the Feature itself targets that release.
- `workflowLabelSources` (index entry and detail file, top-level) is a **filter-only,
  role-independent** projection of configured workflow labels (e.g. `design-approved`,
  `be-completed`) found on **any** child Epic, regardless of Epic role classification — pipeline-owned
  and copied verbatim from the collector's output, with no extra Jira queries. Unlike
  `uiStageLabels`/`uxStageLabels`, these labels never feed `uiEvidence`/`uxEvidence` status or
  scoping; `be-completed` in particular lives on backend/implementation Epics that have no UI/UX
  role at all, so this is its only channel into the index. Each entry carries per-Epic provenance
  (`epicKey`) and scope (`fixVersions`/`components`) for the same single-source scoping used
  elsewhere. Always present (possibly `[]`); empty when the project has no `workflowLabels`
  configured, or on a payload predating this contract.
- `uiEvidence`/`uxEvidence` are a lean, filterable projection of the full detail-file evidence (see
  "Optional — UI/UX Evidence" below): `status`, `conflict`, `scopes[]`, `sources[]` (with
  `status`/`assignee`/`priority`/`resolution` of the source Epic and
  `fixVersions`/`components`/`localStatus`/`stageLabels`/`routingLabels` per source), and `enclaveOnly`
  on `uiEvidence` when the source evidence carries it. `basis[]` and per-source `labels`/`localConflict`/
  `localBasis` — the full provenance trail — are detail-file only, not duplicated into the index. A
  feature with no UI/UX-relevant Epics still gets both fields, defaulted to
  `{status: "unknown", conflict: false, scopes: [], sources: []}` — absence of the fields entirely
  (a payload predating this contract, or a project with no `uiUxEvidence` config) must render
  identically to that same default, never as an error or a different Unknown variant. A consumer
  resolving status for a selected Release/Component must read the matching `scopes[]` entry, never the
  top-level `status` — that aggregate can hide a per-release split (e.g. one child Epic done in one
  release while a sibling Epic is still in progress in another). A consumer that instead presents the
  aggregate explicitly as Feature-wide, as the Releases → Execute "UI/UX by Component" board does, is
  not resolving status for a Release/Component.

## Releases — Execution Feature Detail (`data/releases/execution/features/{KEY}.json`)

Unified per-feature file combining data from pipeline (GitLab CI), Jira enrichment, and tracking data. The `_sources` field tracks when each source last contributed.

```json
{
  "key": "OSAC-123",
  "summary": "Implement model serving autoscaling",

  "_sources": {
    "pipeline": "2026-06-04T12:00:00Z",
    "jira": "2026-06-05T08:30:00Z"
  },

  "status": "In Progress",
  "statusCategory": "In Progress",
  "colorStatus": "Green",
  "ownerStatusColor": "Green",
  "statusNotes": "On track for EA2 delivery",
  "statusSummary": "<p>On track for EA2 delivery</p>",
  "priority": "Normal",
  "assignee": { "displayName": "Alice Smith", "accountId": "5e41b8c03df51b0c937390ec" },
  "pm": { "displayName": "Jane PM" },
  "team": "Model Serving",
  "releaseType": "Feature",
  "fixVersions": ["0.4"],
  "labels": ["core"],
  "components": ["Model Serving"],
  "docsRequired": "Yes",
  "targetEnd": "2026-07-01",
  "riceScore": 42,
  "riceStatus": "complete",
  "isBlocked": false,
  "linkedRfeKey": "RHAIRFE-1234",

  "issueLinks": [
    { "type": "Cloners", "direction": "outward", "linkedKey": "RHAIRFE-1234", "linkedSummary": "...", "linkedStatus": "Approved" }
  ],
  "epics": [
    {
      "key": "OSAC-456",
      "summary": "Epic: Autoscaling backend",
      "status": "In Progress",
      "statusCategory": "In Progress",
      "updated": "2026-05-20T09:00:00.000+0000",
      "fixVersions": ["0.4"],
      "fixVersionSource": "direct",
      "components": ["Model Serving"],
      "componentSource": "direct",
      "assignee": "Alice Smith",
      "parentFeatureKey": "OSAC-123",
      "issueCount": 12,
      "blockerCount": 1,
      "pct": 40,
      "progress": 40,
      "executionIssueCount": 9,
      "doneExecutionIssueCount": 4,
      "completedViaStatus": false,
      "issues": [
        { "key": "OSAC-457", "summary": "Wire up autoscaler webhook", "statusCategory": "Done", "isPreparation": false }
      ]
    }
  ],
  "architect": "Architect Name",
  "parentKey": "RHAISTRAT-100",
  "targetVersions": ["3.5"],

  "metrics": {
    "totalEpics": 5,
    "totalIssues": 30,
    "completionPct": 75,
    "blockerCount": 1,
    "health": "GREEN",
    "executionIssueCount": 22,
    "doneExecutionIssueCount": 15,
    "executionState": "in-progress",
    "executionCoverage": "available",
    "executionCoverageReason": null,
    "effectiveExecutionIssueCount": 20,
    "effectiveDoneExecutionIssueCount": 15,
    "effectiveExecutionState": "in-progress",
    "effectiveExecutionCoverage": "available",
    "effectiveExecutionCoverageReason": null,
    "preparationReadiness": "ready"
  },
  "topology": { "repos": [] },

  "created": "2026-02-26T14:49:47.944+0000",
  "updated": "2026-06-05T08:30:00.000+0000"
}
```

**Notes:**
- `assignee` is an object `{ displayName, accountId }` in the detail (flattened to string in the index). Each epic's own `assignee` (under `epics[]`) is a separate field, already a plain string or `null`
- `colorStatus` and `ownerStatusColor` are identical (backward compat alias during migration)
- `_sources` timestamps indicate data freshness per source; features with only `pipeline` have not been Jira-enriched yet
- `statusNotes` (pipeline) and `statusSummary` (Jira) are different fields with different formats
- Jira-owned fields are authoritative when present; pipeline-owned fields (`metrics`, `topology`) are preserved across Jira syncs
- `aiReview` is optional; only present for features that have been scored by the AI review pipeline
- `metrics.executionIssueCount`, `metrics.doneExecutionIssueCount`, `metrics.executionState`,
  `metrics.executionCoverage`, `metrics.executionCoverageReason`, and `metrics.preparationReadiness`
  are additive, pipeline-owned execution/preparation fields (org-pulse-data project
  config/normalization owns their semantics; org-pulse consumes them read-only and must not
  recompute or reclassify). `executionState` is one of `no-tracked-work` / `not-started` /
  `in-progress` / `complete`, or `null` when `executionCoverage` is `insufficient-data`.
  `executionCoverage` is one of `available` / `empty` / `insufficient-data`.
  `executionCoverageReason` is one of `no-epics` / `preparation-only` / `epics-without-issue-detail`
  / `data-unavailable`, or `null` when `executionCoverage` is `available`. `preparationReadiness` is
  one of `ready` / `pending` / `unknown` / `not-applicable`. `executionIssueCount`/
  `doneExecutionIssueCount` are non-negative integers or `null`; `null` means not computable and
  must be kept distinct from a measured `0`. These fields are separate from — and never derived
  from — `completionPct`/`health`/`colorStatus`/`ownerStatusColor`, which remain in the payload for
  compatibility but are not rendered in Feature List. See `metrics`/`epicMetrics` above for the
  pre-existing SP-weighted legacy rollup these do not replace.
- `metrics.effectiveExecutionIssueCount`, `metrics.effectiveDoneExecutionIssueCount`,
  `metrics.effectiveExecutionState`, `metrics.effectiveExecutionCoverage`, and
  `metrics.effectiveExecutionCoverageReason` are the Epic status-completion override of the raw
  fields above — see the Execution Index notes for the full semantics. org-pulse-data computes and
  owns this classification entirely; org-pulse consumes it read-only.

**Epic provenance (`fixVersionSource`, `componentSource`):** each is one of `direct`, `via-parent-feature`, or `unknown`. Jira-backed projects that set `execution.versionAttribution.epic: "direct-or-parent-feature"` publish `via-parent-feature` for an Epic without its own Fix Versions, inheriting only the parent Feature's versions that exist in the project release registry (all of them, never a single pick), and `unknown` when none can be inherited. Consumers must render `via-parent-feature` values with a visible inherited-source indicator — never as if they were the epic's own — and render `unknown` as an explicit unknown state rather than leaving it blank. `parentFeatureKey`, `issueCount`, `blockerCount`, and `pct`/`progress` (`progress` is an alias of `pct`) make each epic object self-contained for consumers, without a separate lookup into `metrics.epicMetrics[]`.

**Per-Epic execution counts and per-issue preparation flag:** each epic also carries
`executionIssueCount`/`doneExecutionIssueCount` — the same Feature-level fields reused at Epic
scope, following the same null/zero convention: both `null` when that epic has zero collected
issues (`issueCount === 0`, not computable — the same condition as Feature-level
`insufficient-data`), both `0` when its collected issues are all recognized preparation (a verified
empty execution scope for that epic), and real counts otherwise. They are independent of the
legacy, preparation-inclusive `issueCount`/`pct`/`progress` on the same epic. Each issue in
`epics[].issues[]` carries `isPreparation` (boolean, never `null`) marking whether that issue
matched the project's configured preparation-title rule; `false` by default when no rule is
configured. Consumers must read both directly rather than reconstructing them from issue
title/label/type.

**Epic status-completion classification (`completedViaStatus`):** boolean, `true` when the Epic's
`statusCategory` is `Done` (closed, regardless of resolution) — it is then credited as fully done
for `effective*` progress regardless of its actual children's status. Derived by org-pulse-data
purely from `statusCategory`; org-pulse consumes it read-only and must not re-derive it from
`status` itself.

When a merge cycle has no Jira snapshot to arbitrate an Epic (enrichment failed or skipped),
org-pulse compares the Epic's `updated` timestamp against the stored copy: an incoming Epic
older than the one already stored keeps the stored `statusCategory`/`completedViaStatus`/`updated`
rather than reviving a classification a more recent Jira observation already invalidated. Raw issue
data (`issues[]`, execution counts) always comes from the incoming Epic regardless. Epics without a
comparable `updated` on both sides always accept the incoming classification, as before this check
existed.

**Optional — AI Review (`aiReview`):**

AI review scores and metadata pushed by the strat-creator pipeline via the AI Impact module. Stored under a single `aiReview` namespace to avoid field collisions. `humanReviewStatus` is derived from Jira labels during enrichment; sign-off details (`approvedBy`, `approvedAt`) are backfilled from the Jira changelog.

```json
{
  "aiReview": {
    "title": "Feature title from AI pipeline",
    "sourceRfe": "RHAIRFE-456",
    "size": "M",
    "recommendation": "approve",
    "needsAttention": false,
    "humanReviewStatus": "approved",
    "approvedBy": "Jane Doe",
    "approvedAt": "2026-06-01T00:00:00Z",
    "scores": {
      "feasibility": 2,
      "testability": 1,
      "scope": 2,
      "architecture": 2,
      "total": 7
    },
    "reviewers": {
      "feasibility": "approve",
      "testability": "revise",
      "scope": "approve",
      "architecture": "approve"
    },
    "labels": ["strat-creator-auto-created", "strat-creator-human-sign-off"],
    "reviewedAt": "2026-05-15T00:00:00Z",
    "aiInvolvement": "both",
    "provenanceKind": "design-workflow",
    "runId": "run-abc-123",
    "history": [
      {
        "scores": { "feasibility": 1, "testability": 1, "scope": 2, "architecture": 1, "total": 5 },
        "recommendation": "revise",
        "needsAttention": true,
        "humanReviewStatus": "awaiting-review",
        "reviewedAt": "2026-05-01T00:00:00Z"
      }
    ]
  }
}
```

| Field | Type | Description |
|-------|------|-------------|
| `title` | string | AI pipeline's title (may differ from Jira `summary`) |
| `sourceRfe` | string | Source RFE key (e.g. `RHAIRFE-456`) |
| `size` | `S\|M\|L\|XL\|null` | T-shirt size estimate |
| `recommendation` | `approve\|revise\|reject` | Overall recommendation |
| `needsAttention` | boolean | Whether human attention is needed |
| `humanReviewStatus` | `approved\|needs-review\|awaiting-review` | Derived from Jira labels |
| `approvedBy` | string\|null | Who added the sign-off label |
| `approvedAt` | string\|null | When the sign-off label was added |
| `scores` | object | Per-dimension scores (0-2) plus `total` (0-8) |
| `reviewers` | object | Per-dimension verdicts (`approve\|revise\|reject`) |
| `labels` | string[] | Label snapshot from the AI pipeline push |
| `reviewedAt` | string | ISO 8601 timestamp of this review |
| `aiInvolvement` | `both\|created\|revised\|none`\|null | AI provenance: `created` = the design.md carries the AI-workflow stamp, `revised` = an AI review score exists (surfaced in the UI as "Review"), `both` = stamp + score. `null` until the pipeline populates it. Mirrors the same field on PRDs (`rfe-data.json`). |
| `provenanceKind` | string\|null | Sub-type of the detected provenance stamp (e.g. `design-workflow`); `null` when no stamp is present |
| `runId` | string | Pipeline run identifier |
| `verdict` | string\|null | One-sentence summary of the review outcome (optional) |
| `feedback` | string\|null | Structured markdown feedback with strengths/suggestions (optional) |
| `criterionNotes` | object\|null | Per-dimension justification text, keyed by dimension name (optional) |
| `history` | array | Previous review snapshots (max 20, newest first) |
| `prdRecommendation` | `approve\|revise\|null` | PRD bot review verdict (independent of the Design `recommendation` above); `null` if no PRD review was found |
| `prdReviewState` | `CHANGES_REQUESTED\|APPROVED\|null` | Effective human GitHub review state for the PRD PR, reduced from `pulls/{n}/reviews`; only fetched while the PRD PR is open, so it goes stale (but is not re-fetched) once merged or closed |
| `designReviewState` | `CHANGES_REQUESTED\|APPROVED\|null` | Same reduction as `prdReviewState`, for the Design PR |
| `prdPrStatus` | `Open\|Closed\|Merged\|null` | PRD document lifecycle state: `null` = no PRD PR exists (or discoverable) yet. Drives Feature Board PRD-stage classification; never gated on `prdPrUrl` — a historical `Merged` doc can have a `null` URL |
| `prdPrUrl` | string\|null | Optional link enrichment for the PRD PR; absence does not imply the PRD doesn't exist |
| `designPrStatus` | `Open\|Closed\|Merged\|null` | Design document lifecycle state, mirroring `prdPrStatus` for the Design doc: `null` = no design PR exists yet. Drives Feature Board Design-stage classification; never gated on `designPrUrl`. Independent of `designStatus` below — do not substitute one for the other |
| `designPrUrl` | string\|null | Optional link enrichment for the Design PR; absence does not imply the design doesn't exist |
| `designStatus` | `no-design\|pending\|reviewed\|null` | AI Design Review **processing** state (whether/how far the review pipeline has gotten), not Design document lifecycle — use `designPrStatus` for lifecycle |

**Optional — Traffic Signals (`trafficSignals`):**

Heuristic narrative signals for the Feature detail **Traffic Signals** panel (blockers / warnings / flowing). Produced by `feature-traffic` (`deriveTrafficSignals`) or the offline augment script; **not** fetched separately from Jira.

```json
{
  "trafficSignals": {
    "schemaVersion": "1",
    "generatedAt": "2026-04-29T12:00:00.000Z",
    "source": "derived",
    "blockers": [
      {
        "title": "RHOAIENG-999 — integration epic in backlog",
        "detail": "Integration-related epic is Backlog while the feature is incomplete.",
        "issueKeys": ["RHOAIENG-999"]
      }
    ],
    "warnings": [
      {
        "title": "2 stale in-progress issue(s)",
        "detail": "Issues in In Progress with no update in 7+ days.",
        "issueKeys": []
      }
    ],
    "flowing": [
      {
        "title": "RHOAIENG-100 complete",
        "detail": "\"Foundation API layer\" — epic resolved (Closed).",
        "issueKeys": ["RHOAIENG-100"]
      }
    ]
  }
}
```

**Notes:**

- Each signal item has `title` (short headline), `detail` (one or two sentences), and `issueKeys` (Jira keys cited in the signal; may be empty).
- **`source`**: `"derived"` from embedded epic/issue JSON; editors may set `"edited"` after manual refinement (your pipeline may still overwrite on the next fetch unless you preserve edits out-of-band).
- Traffic **blockers** here are **not** the same as Jira **priority = Blocker** — they reflect backlog/integration risk and explicit **`isBlocked`** links on issues.

**Optional — UI/UX Evidence (`uiEvidence`/`uxEvidence`):**

Full-provenance version of the index projection described above. Produced by org-pulse-data's
`fetch_ep_review.py` for the UI/UX workflow (UX Design / UI Design / UI Implementation) tracked
across a Feature's child Epics. Additive: a Feature with no UI/UX-relevant Epics still gets both
fields, with `status: "unknown"`.

```jsonc
{
  "uiEvidence": {
    "status": "not-applicable | unknown | not-started | design | in-progress | completed",
    "conflict": false,
    "enclaveOnly": false,
    "basis": [ { "signal": "label:ui-completed | status", "epicKey": "OSAC-3595" } ],
    "sources": [
      { "epicKey": "OSAC-3595", "epicType": "bootstrap | ui-impl | uix",
        "status": "In Progress", "assignee": "Ada Lovelace", "priority": "Major", "resolution": null,
        "fixVersions": ["0.4"], "components": ["Dashboard"], "labels": ["ui-completed"],
        "stageLabels": ["ui-completed"], "routingLabels": [],
        "localStatus": "completed", "localConflict": false, "localBasis": ["label:ui-completed"] }
    ],
    "scopes": [
      { "fixVersions": ["0.4"], "components": ["Dashboard"], "status": "in-progress",
        "conflict": false, "sourceKeys": ["OSAC-3595", "OSAC-3596"] }
    ]
  },
  "uxEvidence": {
    "status": "not-applicable | unknown | not-started | in-progress | completed",
    "conflict": false, "basis": [ "..." ], "sources": [ "..." ], "scopes": [ "..." ]
  }
}
```

**Notes:**

- `uxEvidence.status` has no `design` value — UX work has no separately tracked design stage the
  way `uiEvidence` does.
- `sources[].epicType` classifies the child Epic's role: `bootstrap` (a UI/UX-labeled Epic whose own
  non-prep children are PRD/design/misc support work, never UI-implementation evidence), `ui-impl`
  (summary/label identifies it as UI implementation work), or `uix` (contributes to both `uiEvidence`
  and `uxEvidence`). An Epic with none of these signals is excluded from both fields entirely.
- `sources[].status`/`assignee`/`priority`/`resolution` are the source Epic's own Jira values (`null`
  when unset; `assignee` is a display name). They are present in both the detail file and the index
  projection and are absent from payloads that predate them, which consumers must treat as "not
  carried", never as "unset". The app's index projection copies them only when present.
- `sources[].labels` are the Epic's full raw label set; `stageLabels`/`routingLabels` are the subset
  that are UI/UX stage or routing labels respectively (e.g. the project's configured `noUiLabel`,
  `enclaveOnlyLabel`). `localStatus`/`localConflict`/`localBasis` are that single source's own
  evidence-tier resolution, independent of the feature-wide `status`/`conflict`/`basis`.
- `basis[]` (feature-wide) and `sources[].localBasis` record which signal (a stage label vs. child-item
  status) won when more than one applied — a label-reported stage can be superseded by newer
  status-supported evidence on the same Epic; see org-pulse-data's evidence-tier rules for precedence.
- `scopes[]` groups sources by their exact effective (`fixVersions`, `components`) — the unit a
  release/component-scoped query or display must match. The top-level `status`/`conflict` are a
  feature-wide aggregate across every source regardless of scope and must never be presented as if
  they were evidence for one specific release/component; always resolve against the matching
  `scopes[]` entry once a Release or Component is selected. A scope's own `status`/`conflict` can
  differ from the feature-wide aggregate (e.g. one release done, a sibling release still in progress).
- **Board routing:** the "UI/UX by Component" board places a Feature in a Release by the Feature's own
  Fix Version only, then routes it to component panels by the union of the Feature's own `components` and
  the `components` of its live source Epics (those whose `resolution` is not a no-work value). A Feature
  can therefore appear under a panel through a source Epic's Component alone, and under several panels
  at once (each card names the other panels it is in). Two rules narrow the union. When `uiEvidence.enclaveOnly`
  is true (and the UI status is not `not-applicable`), only the Enclave panel is eligible, and only if
  the Feature or a live source Epic carries an Enclave Component. A panel's `notInComponents` Components
  (OSAC: CaaS, BMaaS and VMaaS defer to Connectivity&Fabric) exclude the Feature from that panel when
  the Feature's own `components` include one of them; source Epic Components do not trigger that
  exclusion. A Feature left with no panel is shown under the **Other** panel with its reason, never
  dropped: enclave-only label without an Enclave Component, no Component on the Feature or its live
  source Epics, Components that map to no panel, or exclusion by panel rules.
- **Feature-wide display:** the board shows the top-level `status`/`conflict` as a Feature-wide rollup
  across all of the Feature's UI/UX Epics, labelled as such on the card, the UX/UI status filters and the board header.
  Those statuses are not Release- or Component-specific: a Feature can show a rollup that differs from
  the matching `scopes[]` entry (e.g. one release done, a sibling release still in progress). The board
  never reads `scopes[]`, so the card badge, the status filters and their option lists all use the same
  aggregate.
- `enclaveOnly` (on `uiEvidence` only) is a routing flag set by the project's configured
  `enclaveOnlyLabel`, not a status — it does not hide or demote the Feature by itself; a consumer may
  use it to route the Feature differently when also filtering by Component.
- A raw label match (e.g. filtering by `stageLabels`) is only valid when read from the same source
  Epic as any Release/Component also being matched — matching a label on one Epic against a release
  that only appears on a different sibling Epic is a false positive.

**Optional — Workflow Label Sources (`workflowLabelSources`):**

Produced by org-pulse-data's `fetch_ep_review.py` alongside `uiEvidence`/`uxEvidence`, from the same
already-fetched child-Epic data (no extra Jira queries). A **role-independent** scan: unlike
`uiEvidence`/`uxEvidence`, it is not limited to Epics with a `bootstrap`/`ui-impl`/`uix` role — a
workflow label (e.g. `be-completed`) can live on an ordinary backend/implementation Epic that carries
no UI/UX role at all, so this is its only channel into either file. Present identically in both the
index entry and the detail file.

```jsonc
{
  "workflowLabelSources": [
    { "epicKey": "OSAC-3595", "labels": ["design-approved"], "fixVersions": ["0.4"], "components": ["Dashboard"] },
    { "epicKey": "OSAC-3601", "labels": ["be-completed"], "fixVersions": ["0.4"], "components": ["Dashboard"] }
  ]
}
```

- Each entry's `labels` is the subset of the project's configured `workflowLabels` (`uiUxEvidence.workflowLabels`
  in `feature-list-config.json`) found on that one Epic — never the Epic's full raw label set.
- **Filter-only:** these labels never feed `uiEvidence`/`uxEvidence` status, `conflict`, or `scopes[]` —
  presence of `design-approved`/`be-completed` must not change either field's derived value.
- Same single-source-Epic rule as `stageLabels`/`routingLabels`: a label and a Release/Component match
  must come from the same entry's `fixVersions`/`components`, never a different sibling Epic.
- Always present (possibly `[]`); empty when the project has no `workflowLabels` configured.

## Releases — Execution Config (`data/releases/execution/config.json`)

Admin-configurable settings for GitLab CI artifact fetching and Jira enrichment.

```json
{
  "gitlabBaseUrl": "https://gitlab.com",
  "projectPath": "redhat/rhel-ai/agentic-ci/feature-traffic",
  "jobName": "fetch-traffic",
  "branch": "main",
  "artifactPath": "output",
  "refreshIntervalHours": 12,
  "enabled": false,
  "jiraEnrichment": {
    "enabled": false,
    "syncIntervalHours": 6,
    "discoveryEnabled": false,
    "discoveryJql": "project = RHAISTRAT AND issuetype IN (Feature, Initiative) AND created >= -365d"
  }
}
```

**Notes:**
- `enabled` defaults to `false`. Module does nothing until an admin enables it in Settings.
- `artifactPath` is the directory prefix stripped from zip entry paths (e.g., `output/index.json` becomes `index.json`).
- `jiraEnrichment.enabled` enables periodic Jira sync of feature data (6h default cadence).
- `jiraEnrichment.discoveryEnabled` enables Jira JQL discovery of features not yet in the store.
- `jiraEnrichment.discoveryJql` is bounded by `created >= -365d` by default to prevent unbounded results.

## Releases — Execution Last Enrichment (`data/releases/execution/last-enrichment.json`)

Metadata from the most recent Jira enrichment sync.

```json
{
  "status": "success",
  "timestamp": "2026-06-05T08:30:00Z",
  "featureCount": 632,
  "enrichedCount": 630,
  "duration": 24500,
  "lastKey": "RHAISTRAT-1500"
}
```

**Notes:**
- `enrichedCount` may be less than `featureCount` if some Jira lookups failed (partial failure handling).
- `lastKey` is for diagnostics only.

## Releases — Execution Last Fetch (`data/releases/execution/last-fetch.json`)

Metadata from the most recent fetch attempt.

```json
{
  "status": "success",
  "timestamp": "2026-04-08T06:00:12Z",
  "duration": 3400,
  "fileCount": 43,
  "warnings": []
}
```

**Notes:**
- `status` is one of: `"success"`, `"error"`, `"artifact_expired"`
- `duration` is in milliseconds
- `warnings` is only present when there were non-fatal issues (e.g., unparseable JSON files)
- On error: `{ "status": "error", "message": "...", "timestamp": "..." }`
- On artifact expiration: `{ "status": "artifact_expired", "message": "...", "timestamp": "..." }`

---

## Releases — Feature Tracking (`data/releases/execution/tracking-data-{RELEASE_ID}.json`)

Produced entirely by `org-pulse-data`'s `fetch-releases-feature-tracking.py`, one file per release. `org-pulse` is a read-only consumer — it never writes this file or queries Jira/Product Pages for it.

```json
{
  "schemaVersion": 1,
  "releaseId": "osac-0.2-M1",
  "displayName": "OSAC 0.2-M1",
  "fixVersions": ["0.2-M1"],
  "baselineDate": "2026-07-08",
  "baselineSource": "releaseStart+7d",
  "fetchedAt": "2026-08-13T07:56:10Z",
  "featureCount": 3,
  "initialScopeCount": 3,
  "completedCount": 0,
  "counts": {
    "committed": 0,
    "added": 0,
    "dropped": 0,
    "moved": 3,
    "unknown": 0,
    "blockerPriority": 0
  },
  "wasQueryFailed": false,
  "features": [
    {
      "key": "OSAC-1415",
      "summary": "Support cluster upgrade",
      "status": "Review",
      "statusCategory": "In Progress",
      "priority": "Major",
      "assignee": "Vitaliy Emporopulo",
      "components": ["CaaS"],
      "team": "OSAC-Core",
      "isBlockerPriority": false,
      "scopeChange": "moved",
      "fixVersionAddedAt": null,
      "fixVersionRemovedAt": "2026-07-23T12:42:14.449+0000",
      "movedTo": { "releaseId": "osac-0.3", "fixVersion": "0.3" },
      "addedFrom": null,
      "completion": null
    }
  ]
}
```

**Notes:**
- `baselineDate`/`baselineSource` are never fabricated: `baselineSource` is `"override"`, `"unknown"`, or `"releaseStart+{N}d"`. `baselineDate` is `null` only when `baselineSource == "unknown"` — no resolvable baseline exists for the release (no override, no registry `releaseStart`).
- `scopeChange` is one of `null` (retained: in the release at the baseline and still in it), `"added"`, `"dropped"`, `"moved"`, `"unknown"` (baseline is unknown, so scope can't be classified — never conflated with retained).
- `initialScopeCount` is the number of features in the release at the baseline (`committed + dropped + moved`), published by the collector. `featureCount` is a different number: every tracked row, including `"added"`. `null` (never `0`) when the initial scope can't be established — no resolvable baseline, an `"unknown"` feature, or `wasQueryFailed`. `0` is a verified empty baseline. Older artifacts omit the field; the UI treats absent and `null` the same (Unknown) and does not derive it from `counts`.
- `completion` is `"completed"`, `"not-completed"` or `"unknown"` for a feature currently in the release, and `null` for `"dropped"` and `"moved"` features. `completedCount` is the number of `"completed"` features, published by the collector against the project's configured completion criteria; the app applies no status or resolution logic of its own. It is independent of the baseline. `null` when it can't be stated exactly (criteria not configured, or a current feature is `"unknown"`); `0` is a verified zero. Older artifacts omit both fields; the UI treats absent and `null` the same (Unknown). `initialScopeCount` and `completedCount` are also carried in the Execute index `trackingReleases` summaries.
- `movedTo` is only present (non-null) when `scopeChange == "moved"`.
- `addedFrom` is non-null only when `scopeChange == "added"`: `{ "type": "release", "fixVersion", "releaseId" }` (a Fix Version outside this release was swapped out in the same change; `releaseId` is `null` when it isn't in the registry), `{ "type": "new" }` (created with this release's Fix Version), or `{ "type": "unassigned" }` (no other Fix Version was swapped out in the same change — says nothing about earlier history). Older artifacts omit it. The UI shows `release`/`new` in the Scope column and never infers "no previous Fix Version" from `unassigned` or an absent value.
- `team` is the Feature's Jira Team (`customfield_10001`, normalized to its name), `null` when unset.
- `isBlockerPriority` reports Jira `priority == "Blocker"` on the Feature itself — it is **not** a "currently blocked" signal (this repo doesn't collect issue-link blocking state for Features).
- `counts.blockerPriority` excludes features with `scopeChange` of `"dropped"` or `"moved"` — neither remains in the release's current scope.
- `wasQueryFailed` is `true` when the dropped/moved-detection query failed for this release; when `true`, `counts.dropped`/`counts.moved` may undercount.
- One file per active, non-Backlog release with a resolvable `fixVersions`; a release with no eligible fixVersion has no tracking-data file at all (not an empty one).

---

## Releases — Release Plan Index (`data/releases/release-plans/index.json`)

Produced by an `agentic-ci` GitLab CI job (OSAC-4398) running the `/release-plan` skill (OSAC-4397). `org-pulse` is a read-only consumer served via `GET /api/modules/releases/release-plans` — a pure `readFromStorage` passthrough, no LLM call in the app.

```json
{
  "schemaVersion": 1,
  "versions": [
    { "version": "0.3", "generatedAt": "2026-08-19 14:35", "priorVersion": "0.2", "badge": "Developer Preview" }
  ]
}
```

**Notes:**
- `versions` is an array of version-metadata objects, **not bare strings** — each entry carries `version` plus a copy of the target version's `metadata` fields. Consumers must read `.version` off each entry (e.g. to populate a picker); do not assume `versions` is `string[]`.
- List of published release-plan versions, used to populate the frontend version picker. Adding a new published version (new file + this index update) requires no dashboard code change.

## Releases — Release Plan (`data/releases/release-plans/{version}.json`)

Structured JSON output of the `/release-plan` skill (schema owned by `osac-ai-skills` PR #19 / `skills/release-plan/references/json-schema.md`) — a forward-looking report of what an OSAC version will deliver, served via `GET /api/modules/releases/release-plan?version=`.

```json
{
  "metadata": { "version": "0.3", "priorVersion": "0.2", "generatedAt": "2026-08-19 14:35", "badge": "Developer Preview" },
  "vision": { "summary": "...", "metrics": [{ "num": 41, "label": "Features in 0.3" }] },
  "serviceMatrix": {
    "services": ["CaaS", "VMaaS", "BMaaS", "MaaS"],
    "rows": [
      {
        "dimension": "API",
        "cells": {
          "CaaS": [
            { "version": "0.1", "isTarget": false, "text": "Cluster provisioning via HyperShift + Metal3" },
            { "version": "+0.3", "isTarget": true, "text": "Cluster upgrade automation" }
          ],
          "VMaaS": "—",
          "BMaaS": "—",
          "MaaS": "—"
        }
      }
    ]
  },
  "useCaseCards": [
    {
      "key": "caas",
      "title": "CaaS — Cluster Provisioning",
      "items": [
        { "jira": "OSAC-1191", "title": "Cluster provisioning via HyperShift + Metal3", "version": "0.1", "isTarget": false, "status": "Done ✅", "customers": [] },
        { "jira": "OSAC-1415", "title": "Support cluster upgrade", "version": "+0.3", "isTarget": true, "status": "In Review", "customers": ["Moc", "Telenor"] }
      ]
    }
  ],
  "customerCoverage": {
    "ncp": [{ "req": "CNP02", "requirement": "Declarative Resource Interfaces", "coverage": "...", "version": "0.2", "status": "Partial" }],
    "byCustomer": [{ "customer": "MOC", "rows": [{ "key": "OSAC-1415", "feature": "Support cluster upgrade", "version": "0.3", "status": "In Review" }] }]
  },
  "cumulativeProgression": [
    {
      "useCase": "CaaS — Cluster Provisioning",
      "versions": [{ "version": "0.1", "isTarget": false, "items": [{ "jira": "OSAC-1191", "text": "Cluster provisioning via HyperShift + Metal3 + BCM inventory" }] }]
    }
  ],
  "featureInventory": [
    {
      "group": "CaaS — Cluster Provisioning",
      "features": [{ "key": "OSAC-1415", "summary": "Support cluster upgrade", "customers": ["Moc", "Telenor"], "status": "In Review" }]
    },
    {
      "group": "Spikes (Investigations)",
      "features": [{ "key": "OSAC-2850", "summary": "[spike] Investigate Slurm cluster setup using BMaaS API", "customers": ["Moc", "Telefonica"], "status": "Planned" }]
    }
  ],
  "notes": {
    "needsDecomposition": [{ "jira": "OSAC-3784", "title": "Billing Integration MVP", "note": "large scope, needs epic breakdown" }],
    "spikes": [{ "jira": "OSAC-2850", "title": "...", "note": "investigation, not a delivered capability" }],
    "backlog": [{ "jira": "OSAC-63", "title": "Activity and Audit Log API", "customers": ["MOC", "Telenor", "Jio", "Telus"], "note": "Backlog" }]
  }
}
```

**Notes:**
- All Jira references are bare keys (`jira`/`key` fields, e.g. `"OSAC-1415"`) — no embedded URLs anywhere in the JSON. Consumers (the frontend view) build `https://redhat.atlassian.net/browse/<key>` themselves.
- `serviceMatrix.rows[].cells[service]` is either an array of `{version, isTarget, text}` entries, or the literal string `"—"` when that service/dimension has no history in any version — consumers must handle both shapes per cell. When the array form is used, it only contains entries for versions that actually added a capability — a version that added nothing to an otherwise-populated cell is omitted from the array entirely, never included with placeholder/dash text.
- `useCaseCards[].items` are cumulative across all versions, not just the target: each item carries `version` (`"0.1"`, `"0.2"`, …, or `"+<TARGET>"`) and `isTarget` (`true` only for the target version's additions), same convention as `serviceMatrix` cell entries. Versions that added nothing to a use case are omitted, same as `cumulativeProgression`. Every item also carries `status` (same values as `featureInventory`); the frontend (`ReleasePlanView.vue`) only renders it as a visible `(status)` caveat for prior-version items (`isTarget: false`) that aren't Closed/Done, since a target-version item being Planned/In Progress is expected in a forward-looking report.
- `cumulativeProgression[].versions` omits versions that added nothing to that use case — never backfilled with empty rows.
- `featureInventory` groups spikes into their own `"Spikes (Investigations)"` group; there is never a standalone `"UI"` group (UI work is attributed to the service it serves).
- `status` strings are already the display-ready mapped Jira status (`"Done ✅"`, `"In Progress"`, `"In Review"`, `"Planned"`) — render verbatim.
- `customerCoverage` is an object, not an array: `ncp` (fixed NCP requirements table) plus `byCustomer` (array of `{customer, rows}` for other customers).
- Generated externally by the `agentic-ci` CI job (OSAC-4398); `org-pulse` never computes or caches this data — pure storage passthrough, per the "app is a display layer" hard constraint.

---

## Release Health Cache — `data/releases/planning/health-cache-{version}-{phase}.json`

Generated by the health pipeline (`runHealthPipeline()`). Version 3 adds planning-phase support.

```json
{
  "healthCacheVersion": 3,
  "cachedAt": "2026-06-09T14:30:00.000Z",
  "version": "3.5",
  "releasePhaseMode": "planning",
  "milestones": { "ea1Freeze": "...", "gaFreeze": "..." },
  "summary": {
    "totalFeatures": 45,
    "byRisk": { "green": 30, "yellow": 10, "red": 5 },
    "planningReadiness": {
      "totalChecked": 45,
      "fullyReady": 30,
      "withHardBlockers": 10,
      "withWarnings": 5,
      "byCheck": { "DoR-P1": 40, "DoR-P2": 42, "DoR-P3": 45, "DoR-P4": 35, "DoR-P5": 38 }
    }
  },
  "features": [
    {
      "key": "RHOAIENG-1001",
      "planningChecks": {
        "checks": [
          { "id": "DoR-P1", "label": "Components Set", "passed": true, "severity": "hard-blocker", "detail": "Model Serving" }
        ],
        "passedCount": 5,
        "totalCount": 5,
        "hasHardBlockers": false,
        "hardBlockersFailed": []
      }
    }
  ]
}
```

| Field | Type | Added In | Description |
|-------|------|----------|-------------|
| `healthCacheVersion` | number | v1 | Schema version (bumped from 2 to 3 for planning checks) |
| `releasePhaseMode` | `"planning"` / `"execution"` / `"unknown"` | v3 | Derived from `computeMilestoneInfo().currentPhase`. `"planning"` = before GA Freeze. |
| `summary.planningReadiness` | object / null | v3 | Aggregated planning check results. Null when not in planning mode or `enablePlanningChecks` is false. |
| `summary.planningReadiness.byCheck` | object | v3 | Map of check ID to count of features passing that check (e.g., `{ "DoR-P1": 40 }`). |
| `features[].planningChecks` | object / null | v3 | Per-feature planning readiness checks (DoR-P series). Null when checks are disabled or mode is not `"planning"`. |
| `features[].planningChecks.checks[]` | array | v3 | Array of `{ id, label, passed, severity, detail }` objects. All checks have `severity: "hard-blocker"`. |
| `features[].planningChecks.hasHardBlockers` | boolean | v3 | True if any hard-blocker check failed. |
| `features[].planningChecks.hardBlockersFailed` | array | v3 | Subset of `checks` where `severity === "hard-blocker"` and `passed === false`. |

**Planning check IDs:**

| ID | Label | Data Source |
|----|-------|-------------|
| DoR-P1 | Components Set | `feature.components` |
| DoR-P2 | Product Manager Assigned | `feature.pm` |
| DoR-P3 | Release Type Set | `feature.phase` / `feature.releaseType` |
| DoR-P4 | Child Epics Created | `feature.epicCount` (enriched from execution index) |
| DoR-P5 | RFE Linked | `feature.rfe` / `feature.parentKey` |

**Graceful degradation:** If `releasePhaseMode` is missing, treat as `"unknown"` (show execution-mode view). If `planningChecks` is null on a feature, show `"--"` in the planning checks column. If `planningReadiness` is null in summary, hide the planning readiness banner.

---

## Health Metrics — `data/health-metrics/`

### Usage Events — `data/health-metrics/events/YYYY-MM.jsonl`

JSON Lines format (one JSON object per line). Partitioned by month for efficient retention pruning.

```
{"ts":"2026-05-11T15:30:00.000Z","page":"team-tracker::org-dashboard","email":"user@redhat.com","userType":"Backend","roles":["admin"]}
```

| Field | Type | Description |
|-------|------|-------------|
| `ts` | ISO string | Timestamp of the page view |
| `page` | string | `moduleSlug::viewId` composite key |
| `email` | string | User email (for unique-user counting) |
| `userType` | string | Value from configured person field at event time, or `"unknown"` |
| `roles` | string[] | User's roles at event time (e.g., `["admin"]`, `["team-admin"]`, `[]`). Legacy events may have `permissionTier` string instead; the aggregator handles both formats. |

### Monthly Aggregates — `data/health-metrics/aggregates/YYYY-MM.json`

```json
{
  "month": "2026-05",
  "generatedAt": "2026-06-01T06:00:00.000Z",
  "pages": {
    "team-tracker::org-dashboard": {
      "views": 342,
      "uniqueUsers": 28,
      "byUserType": { "Backend": 12, "Frontend": 8, "unknown": 3 },
      "byRole": { "admin": 3, "team-admin": 2, "planning-manager": 5 },
      "byPermissionTier": { "admin": 3, "manager": 10, "user": 15 }
    }
  }
}
```

### Configuration — `data/health-metrics/config.json`

```json
{
  "userTypeFieldId": "field_rq0001",
  "retentionDays": 90
}
```

### Opt-Out List — `data/health-metrics/opted-out.json`

```json
{
  "emails": ["user-who-opted-out@redhat.com"]
}
```

---

## Releases — Hygiene Features (`data/releases/hygiene/features-{version}.json`)

Per-release hygiene compliance data. Generated by the hygiene refresh handler, which fetches features from Jira and evaluates them against enabled hygiene rules.

```json
{
  "fetchedAt": "2026-05-19T06:00:00.000Z",
  "version": "RHOAI 2.14",
  "features": {
    "RHAISTRAT-1045": {
      "key": "RHAISTRAT-1045",
      "summary": "Enable GPU autoscaling for model serving",
      "issueType": "Feature",
      "status": "In Progress",
      "statusCategory": "In Progress",
      "assignee": "Jane Doe",
      "team": "Model Serving",
      "fixVersions": ["RHOAI-2.14"],
      "components": ["serving-runtime"],
      "labels": ["GPU-as-a-Service"],
      "releaseType": "GA",
      "statusSummary": "GPU autoscaling feature is progressing well.",
      "colorStatus": "Green",
      "docsRequired": "Yes",
      "targetEnd": "2026-06-15",
      "riceStatus": "complete",
      "riceScore": 42,
      "linkedRfeKey": "RHAIRFE-100",
      "linkedRfeApproved": true,
      "statusEnteredAt": "2026-04-15T10:00:00.000Z",
      "statusSummaryUpdated": "2026-05-10T10:00:00.000Z",
      "violations": [
        {
          "id": "missing-color-status",
          "name": "Missing Color Status",
          "category": "metadata",
          "message": "This issue is in In Progress but has no color status set.",
          "remediation": "Open the issue in Jira and set the Color Status field."
        }
      ]
    }
  }
}
```

**Notes:**
- `features` is keyed by Jira issue key (not an array)
- `team` may be `null` when unassigned; `components` may be `[]`
- `assignee` is a display name string or `null`
- `violations` is an array of rule violations found by `evaluateHygiene()`. Empty array `[]` when the feature passes all rules
- Each violation has: `id` (rule identifier, e.g. `"missing-assignee"`), `name` (human label), `category` (`"ownership"`, `"timeliness"`, `"metadata"`, or `"lifecycle"`), `message` (contextual sentence), `remediation` (action guidance)
- `statusEnteredAt` and `statusSummaryUpdated` are ISO 8601 timestamps used by timeliness rules
- `linkedRfeApproved` is `true` only when the feature has a `clones` link to an RFE in Approved status
- File path uses the version display name (may contain spaces, e.g. `features-RHOAI 2.14.json`)

## Releases — Project-driven Jira Hygiene (`data/projects/<projectId>/sources/jira-hygiene/registry.json`)

The `org-pulse-data` project profile declares a `jira-hygiene` Jira source and a `jiraHygiene` capability with its artifact key. Its source collection settings select enabled rule IDs, active-status semantics, issue types and optional field mappings. The collector resolves Jira project identity from that same profile, then publishes configuration and results together in one project publication envelope. The app serves only the selected project's declared artifact through `GET /api/modules/releases/hygiene/project-hygiene?projectId=<projectId>` and `/config?projectId=<projectId>`; it does not query Jira or write policy.

```json
{
  "schemaVersion": 1,
  "projectId": "flightctl",
  "profileRevision": "84d6e4c515154de5",
  "artifactKey": "sources/jira-hygiene/registry.json",
  "source": { "id": "jira-hygiene", "kind": "jira", "revision": "<configuration-sha256>", "runId": null },
  "generatedAt": "2026-10-05T11:00:00Z",
  "state": "supported",
  "freshness": "fresh",
  "partial": false,
  "data": {
    "projectId": "flightctl",
    "profileRevision": "84d6e4c515154de5",
    "artifactKey": "sources/jira-hygiene/registry.json",
    "projectKey": "EDM",
    "configuredRuleIds": ["in-progress-no-assignee"],
    "evaluatedRuleIds": ["in-progress-no-assignee"],
    "successfulRuleIds": ["in-progress-no-assignee"],
    "configuration": {
      "projectId": "flightctl",
      "projectKey": "EDM",
      "configRevision": "<configuration-sha256>",
      "enabledRuleIds": ["in-progress-no-assignee"],
      "activeStatusSelector": { "field": "statusCategory", "value": "In Progress" },
      "fieldMappings": {},
      "rules": [
        { "id": "in-progress-no-assignee", "enabled": true, "jql": "project = EDM AND statusCategory = \"In Progress\" AND assignee is EMPTY" },
        { "id": "no-team", "enabled": false, "disabledReason": "Pending Team mapping and ownership policy confirmation." }
      ]
    },
    "partial": false,
    "errors": [],
    "summary": { "uniqueIssueCount": 1, "totalRuleMatches": 1, "affectedRuleCount": 1, "failedRuleCount": 0 },
    "rules": [
      { "id": "in-progress-no-assignee", "count": 1, "issues": [{ "key": "EDM-101", "assignee": null, "jiraUrl": "https://redhat.atlassian.net/browse/EDM-101" }] }
    ]
  }
}
```

**Notes:**
- `profileRevision`, `artifactKey`, source/config revision, project identity and rule IDs must agree across the envelope, configuration and result data. The backend validates these relationships and rejects foreign Jira issue keys.
- The reusable catalog has five stable rules. OSAC keeps its original five query semantics, including exact `status = "In Progress"` and the Epic rule's existing `parent is EMPTY` predicate. Flight Control enables only missing-assignee using the configured active `statusCategory`; fix-version, hierarchy, component and team rules remain disabled with policy reasons. Disabled rules are not evaluated and do not contribute zero counts.
- Team fields are fetched and serialized only when a profile maps Team for its enabled rules. Flight Control has no Team mapping; empty or unused fields are not presented as Team findings.
- `summary.uniqueIssueCount` deduplicates issue keys across successful rules. `summary.totalRuleMatches` sums per-rule counts, so one issue matching multiple rules contributes once to the unique count and once per matching rule to total matches.
- A verified no-match publication has `state: "empty"`. A failed rule has `count: -1`, `issues: []`, and a corresponding `errors[]` entry; it is not a zero-match result. Partial failures retain successful rules. If every configured query fails, the collector preserves the last good artifact and writes `projects/<projectId>/_publication/sources%2Fjira-hygiene%2Fregistry.json.status.json`; the app marks that snapshot stale or reports unavailable when no last-good snapshot exists.
- `jiraUrl` is computed by the collector from the profile's Jira base URL and issue key. The app uses it as published.
- During migration, the profile may declare an explicit OSAC-only `legacyMigration` capability listing the two root hygiene artifacts. Those files remain available for older deployments and are used only for the selected OSAC profile when its project-qualified artifact is absent. There is no generic root-artifact fallback for EDM or unknown projects.
- The separate release-version `/features`, `/summary` and `/refresh-all` workflows remain outside this project-wide migration and keep their existing OSAC scope.

## System Health — Disconnected Readiness Reports (`data/system-health/disconnected/reports.json`)

Disconnected readiness reports tracking repository readiness scores for disconnected environments. Generated by the disconnected readiness scheduler.

```json
{
  "lastSyncedAt": "2026-06-09T14:30:00.000Z",
  "repoCount": 6,
  "repos": {
    "opendatahub-io/odh-dashboard": {
      "latest": {
        "repo": "opendatahub-io/odh-dashboard",
        "date": "2026-06-09T12:00:00.000Z",
        "score": "READY",
        "blockerCount": 0,
        "infoCount": 2,
        "ruleCount": 5,
        "rulesPassedCount": 5,
        "rules": [
          {
            "name": "image-manifest-complete",
            "passed": true,
            "blockers": 0,
            "infos": 1,
            "findings": [
              {
                "severity": "info",
                "file": "manifests/overlays/odh/params.env",
                "line": 5,
                "image": "quay.io/opendatahub/odh-dashboard",
                "message": "Image listed in RelatedImages manifest"
              }
            ]
          }
        ],
        "false_positive_help": null
      },
      "history": [
        {
          "score": "READY",
          "blockerCount": 0,
          "infoCount": 1,
          "ruleCount": 5,
          "rulesPassedCount": 5,
          "date": "2026-06-08T10:00:00.000Z"
        }
      ]
    }
  }
}
```

**Top-level fields:**
- `lastSyncedAt`: ISO timestamp when reports were last generated
- `repoCount`: Total number of repositories tracked
- `repos`: Object mapping repository keys (org/name format) to report data

**Per-repository structure:**
- `latest`: Most recent readiness assessment containing full rule breakdown
- `history`: Array of historical assessments (summary data only, sorted newest-first)

**Latest assessment fields:**
- `repo`: Repository identifier (org/name format)
- `date`: ISO timestamp when assessment was performed
- `score`: Overall readiness score (`"READY"` or `"NOT READY"`)
- `blockerCount`: Number of failing rules with blocker-severity findings
- `infoCount`: Number of informational findings across all rules
- `ruleCount`: Total number of rules evaluated
- `rulesPassedCount`: Number of rules that passed
- `rules`: Array of detailed rule results with findings
- `false_positive_help`: Exception configuration suggestions (null if no help available)

**Rule structure:**
- `name`: Rule identifier (e.g., `"image-manifest-complete"`)
- `passed`: Boolean indicating if rule passed overall
- `blockers`: Number of blocker-severity findings for this rule
- `infos`: Number of info-severity findings for this rule
- `findings`: Array of individual rule violations/notes

**Finding structure:**
- `severity`: Finding severity (`"blocker"` or `"info"`)
- `file`: Source file where finding was detected
- `line`: Line number in source file
- `image`: Container image reference (empty string if not image-related)
- `message`: Human-readable description of the finding

**History entry fields:**
- `score`: Overall readiness score
- `blockerCount`: Number of blocker findings
- `infoCount`: Number of info findings  
- `ruleCount`: Total rules evaluated
- `rulesPassedCount`: Rules that passed
- `date`: Assessment timestamp

---

## System Health — OSAC CI Daily Digest (`data/ci-digest-data.json`)

Root-level (not module-namespaced) — delivered directly to the shared data-volume root by `org-pulse-data`'s `fetch-ci-digest.py`, which pulls the newest `ci-digest-data` workflow artifact from `osac-project/osac-test-infra`'s `ci-daily-digest.yml` workflow. `org-pulse` is a read-only consumer served via `GET /api/modules/system-health/ci-digest` — a pure `readFromStorage` passthrough, same pattern as the Releases module's release-plan routes. `digest` is the producer's payload, stored unmodified.

```json
{
  "source": {
    "repo": "osac-project/osac-test-infra",
    "workflow": "ci-daily-digest.yml",
    "runId": 34495310704,
    "runUrl": "https://github.com/osac-project/osac-test-infra/actions/runs/34495310704",
    "runConclusion": "success",
    "artifactId": 10159505017,
    "artifactCreatedAt": "2026-09-10T15:23:35Z"
  },
  "fetchedAt": "2026-09-10T15:24:02Z",
  "digest": {
    "periodic_24h": { "success": 42, "failure": 2, "success_rate": 0.9545 },
    "periodic_72h": { "success": 103, "failure": 22, "success_rate": 0.824 },
    "infra_24h": { "infra_total": 0, "test_total": 7, "unattributed_total": 0, "total_failures": 7, "infra_by_step": [] },
    "infra_72h": { "infra_total": 44, "test_total": 49, "unattributed_total": 0, "total_failures": 93, "infra_by_step": [{ "step": "Teardown", "count": 10 }] },
    "periodic_infra_24h": { "infra_total": 0, "test_total": 2, "unattributed_total": 0, "total_failures": 2, "infra_by_step": [] },
    "periodic_infra_72h": { "infra_total": 0, "test_total": 22, "unattributed_total": 0, "total_failures": 22, "infra_by_step": [] },
    "merge_time": {
      "median_approval_to_merge_seconds": 16482, "median_approval_to_merge_display": "4h 34m 42s",
      "avg_approval_to_merge_display": "29h 56m 14s", "approved_count": 40, "count": 121,
      "median_queue_wait_seconds": 4309, "median_queue_wait_display": "1h 11m 49s",
      "avg_queue_wait_display": "1h 7m 24s", "via_merge_queue_count": 59, "avg_retest_count": 10.5,
      "by_repo": [{ "repo": "osac", "median_approval_to_merge_seconds": 18310, "median_approval_to_merge_display": "5h 5m 10s", "approved_count": 36, "count": 71, "median_queue_wait_seconds": 4309, "median_queue_wait_display": "1h 11m 49s", "via_merge_queue_count": 54 }]
    },
    "merge_time_24h": "... same shape as merge_time, over the last 24h ...",
    "flake_rate": 0.0783,
    "mttr": { "mttr_display": "1h 28m 12s", "num_recoveries": 159 },
    "top_failing": { "workflow": "E2E CaaS Full Install", "failure": 12 },
    "jobs_per_pr": {
      "distinct_prs": 234, "total_jobs": 2718, "avg_jobs_per_pr": 11.62, "median_jobs_per_pr": 6.0,
      "histogram": [{ "bucket": "1", "prs": 4, "success": 4, "cancelled": 0, "failure": 0 }],
      "top_prs": [{ "repo": "osac", "pr": "#734", "jobs": 321 }],
      "outcomes": [{ "outcome": "Success", "count": 2114 }, { "outcome": "Cancelled", "count": 373 }, { "outcome": "Failure", "count": 219 }]
    },
    "now": "2026-09-10 15:23 UTC"
  }
}
```

**`source` (provenance, added by the fetcher, not the producer):**
- `runId` / `runUrl` / `runConclusion`: the GitHub Actions workflow run the artifact came from. **`runConclusion` may be `"failure"` even for a perfectly valid report** — e.g. a downstream Slack-post step failing after the report was already written and uploaded `if: always()`. Never use `runConclusion` as a proxy for report health; use `digest` field values (and the `now`/`fetchedAt` timestamps for freshness) instead.
- `artifactId` / `artifactCreatedAt`: identify the specific workflow artifact consumed, for dedup on the next fetch.

**`fetchedAt`** is when `org-pulse-data` ingested the artifact (ISO 8601). **`digest.now`** is when the producer generated the report, in its own display format (`"YYYY-MM-DD HH:MM UTC"`, not ISO) — this is the timestamp to show as "report generated at" and to base staleness on, since `fetchedAt` only proves ingestion happened, not that the report itself is recent. `org-pulse`'s CI Daily Digest view (`modules/system-health/client/views/CiDigestView.vue`) flags the report as stale once `digest.now` is more than 36 hours old (one missed daily run plus buffer).

**Null semantics — `flake_rate` and `top_failing` are not interchangeable "no data" placeholders:**
- `flake_rate: null` means there were **zero e2e successes at all** in the 7-day window (no denominator to compute a rate from) — genuinely unknown, not "0% flaky". A real 0% (some successes, none of them flaky) is reported as `0`, distinct from `null`.
- `top_failing: null` means **no workflow had any failures** in the 24h window — a healthy signal, reported in the UI as `"None"`, never conflated with the "n/a"/"no data" wording used for `flake_rate: null` or a zero-run periodic window.
- `mttr: null` means no e2e workflow recovered from a failure in the 7-day window (could be zero incidents, or zero recoveries yet) — rendered as "no recoveries yet".

**Other shape notes:**
- `periodic_24h.success_rate` / `periodic_72h.success_rate` should not be read directly when `success + failure === 0`: the producer returns `0` (not `null`) in that case, so consumers must compute `success + failure === 0 ? null : success_rate` themselves (mirrors `decisive_rate()` / `decisiveRate()` in the producer's own `post-ci-digest.py` and HTML template) rather than trusting a bare `0` as "0% success".
- `merge_time.by_repo[]` / `merge_time_24h.by_repo[]` only include repos with at least one merged PR in that specific window — a repo present in the 7d list may be absent from the 24h list, and vice versa.
- Reference implementation for content/section hierarchy: `monitoring/scripts/ci-digest-report-template.html` and `monitoring/scripts/post-ci-digest.py` in `osac-project/osac-test-infra`.

---

## System Health — CI Duty (`data/ci-duty-data.json`)

Root-level (not module-namespaced) — delivered directly to the shared data-volume root by `org-pulse-data`'s `fetch-ci-duty-data.py`, which reads a private Google Sheet roster. `org-pulse` is a read-only consumer served via `GET /api/modules/system-health/ci-duty` — a pure `readFromStorage` passthrough, same pattern as CI Digest.

```json
{
  "generatedAt": "2026-09-17T08:00:00Z",
  "entries": [
    { "lead": "Riccardo Piccoli", "workgroup": "CaaS", "startDate": "2026-09-16", "endDate": "2026-09-22" }
  ]
}
```

**Shape notes:**
- `startDate`/`endDate` are date-only `YYYY-MM-DD` strings, both ends inclusive.
- Entries carry no `current`/`next`/`isCurrent` flags — that selection is computed by the consumer at read time against "today" (see `modules/system-health/client/composables/useCiDuty.js`), so the file can be regenerated independent of when it's read.
- The collector rejects (and keeps the last good file for) missing/malformed fields, `startDate > endDate`, duplicate entries, and overlapping date ranges — the published file should never contain them, but consumers should still resolve overlaps deterministically as defense in depth.

---

## Catalyst Showcase Data — `data/catalyst-showcase/showcase-data.json`

Synced from a Google Sheet via the catalyst-showcase module. Contains all showcase entries and strategy pillar definitions.

```json
{
  "fetchedAt": "2026-06-22T10:00:00Z",
  "pillars": [
    {
      "pillarKey": "model-inference",
      "title": "Model Inference",
      "summary": "Scalable serving of AI/ML models in production",
      "sortOrder": 1,
      "visualUrl": ""
    }
  ],
  "entries": [
    {
      "slug": "vllm-serving",
      "title": "vLLM Model Serving",
      "status": "active",
      "sortOrder": 1,
      "shortSummary": "High-performance LLM inference serving.",
      "customerProblem": "Problem statement text.",
      "solutionSummary": "Solution description text.",
      "capabilityTags": ["model-serving", "gpu-optimization"],
      "customerNeedTags": ["low-latency-inference"],
      "strategyPillarKey": "model-inference",
      "lineage": "pure-open-source",
      "openshiftStory": "",
      "openSourceStory": "Upstream contribution details.",
      "ubiStory": "",
      "demoVideoUrl": "https://youtube.com/watch?v=...",
      "posterImageUrl": "",
      "githubUrl": "https://github.com/org/repo",
      "quayUrl": "",
      "blogUrl": "",
      "orgPulseUrl": "",
      "otherResourceUrls": "",
      "mermaidSource": "flowchart LR\n  A --> B",
      "searchKeywords": ["vllm", "inference"],
      "knownGoodWith": ["RHEL AI"],
      "salesNotes": "Sales positioning notes."
    }
  ]
}
```

| Field | Type | Description |
|-------|------|-------------|
| `fetchedAt` | ISO string | Timestamp of last successful sync |
| `pillars[].pillarKey` | string | Unique identifier (e.g., `model-inference`, `agentic-ai`) |
| `pillars[].sortOrder` | number | Display order |
| `pillars[].visualUrl` | string | Optional banner image URL |
| `entries[].slug` | string | URL-safe unique identifier |
| `entries[].status` | string | `active`, `draft`, or `archived` |
| `entries[].sortOrder` | number | Display order |
| `entries[].strategyPillarKey` | string | References `pillars[].pillarKey` |
| `entries[].lineage` | string | `pure-open-source`, `openshift-oriented`, or `both` |
| `entries[].capabilityTags` | string[] | Technical capability tags (pipe-delimited in sheet) |
| `entries[].customerNeedTags` | string[] | Customer need tags (pipe-delimited in sheet) |
| `entries[].searchKeywords` | string[] | Additional search terms (pipe-delimited in sheet) |
| `entries[].knownGoodWith` | string[] | Compatible products (pipe-delimited in sheet) |
| `entries[].githubUrl` | string | Pipe-separated GitHub repo URLs |
| `entries[].quayUrl` | string | Pipe-separated Quay repo URLs |
| `entries[].otherResourceUrls` | string | Pipe-separated misc resource URLs |
| `entries[].mermaidSource` | string | Mermaid diagram source (rendered on detail page) |

---

## Product Builds — OSAC Build History (`data/osac-builds-data.json`)

Root-level (not module-namespaced). Served via `GET /api/modules/product-builds/osac/builds`, a pure `readFromStorage` passthrough. Consumed by `modules/product-builds/client/views/OsacBuildsView.vue`.

```json
{
  "schemaVersion": 1,
  "lastFetchedAt": "2026-09-16T03:41:07Z",
  "builds": [
    {
      "runId": 1,
      "runUrl": "https://github.com/osac-project/osac/actions/runs/1",
      "mode": "nightly",
      "version": "0.0.10-nightly.1",
      "publishedAt": "2026-09-16T03:41:07Z",
      "e2eSkipped": false,
      "charts": [{ "name": "osac", "version": "0.0.10-nightly.1", "url": "https://github.com/orgs/osac-project/packages/container/charts%2Fosac/1253573494?tag=0.0.10-nightly.1" }],
      "images": ["ghcr.io/osac-project/osac-ui:sha-abc"]
    }
  ]
}
```

| Field | Type | Description |
|-------|------|--------------|
| `schemaVersion` | number | Envelope schema version |
| `lastFetchedAt` | ISO string \| null | When the build list was last fetched |
| `builds[].runId` | number | GitHub Actions run ID |
| `builds[].runUrl` | string | Link to the GitHub Actions run |
| `builds[].mode` | string | `nightly` or `release` |
| `builds[].version` | string | Published build version |
| `builds[].publishedAt` | ISO string | Publish timestamp; the view sorts builds by this field, newest first |
| `builds[].e2eSkipped` | boolean | Whether end-to-end tests were skipped for this build |
| `builds[].charts[]` | array | `{ name, version, url? }` — Helm charts published with this build; `url` links to the exact published chart version and is optional |
| `builds[].images[]` | string[] | Container image references published with this build |

---

## OSAC Test Coverage — `coverage/`

`coverage/latest.json` is the reporter's `report.json` verbatim;
`coverage/history/YYYY-MM-DD.json` is `{ date, commit, overview }`.

Each `overview` row is `{ key, area, group, verdict, unit, integration, e2e, gaps }`;
a tier is `{ state, display }` (`value`, `zero`, `unavailable`, `blocked`, `na`, `none`).
`detail` comes from `features[].metrics[tier].detail`; `pending` counts inferred mappings.

Missing/invalid files serve an empty response; non-`value`/`zero` states are never 0%.

---

## Fixture Rules

The `fixtures/` directory provides read-only demo data used when `DEMO_MODE=true`. These rules prevent data format drift:

1. **Fixtures must match production JSON structure.** When the backend changes how it writes a data file, update the corresponding fixture to use the same shape.
2. **Test mocks should match production format.** Unit test mock data (e.g., in `__tests__/`) should use the production JSON structure as the primary format. Add separate backward-compatibility tests if old formats need to be supported.
3. **Verify against real data.** If you're unsure of a data file's format, check the actual files in `data/` (symlinked from the main worktree) rather than trusting fixtures alone.
4. **Generate pipeline-derived fields from the producer, not by hand.** The `executionIssueCount`/`doneExecutionIssueCount`/`executionState`/`executionCoverage`/`executionCoverageReason`/`preparationReadiness` values on a representative subset of `fixtures/releases/execution/` features (e.g. `TEST1-1131`, `TEST1-1045`, `TEST1-284`, `TEST1-15`, `TEST1-157`, `TEST1-576`) were produced by calling org-pulse-data's `compute_metrics`/`compute_preparation_readiness` with controlled epic/issue inputs, one per execution/coverage/readiness state. The same six fixtures' `epics[].issues[].isPreparation` and per-epic `executionIssueCount`/`doneExecutionIssueCount` were produced by calling `is_preparation_issue()` against each fixture's own issue titles. The remaining fixtures intentionally omit these fields to keep covering the pre-contract/missing-metrics case.
5. **Epic status-completion override fixtures.** `TEST1-9101`–`TEST1-9104` (OSAC-5234) were produced by calling org-pulse-data's `enrich_epics_with_provenance`/`compute_metrics`/`build_index_entry`/`build_detail_json` against hand-built Epic/issue inputs, one per scenario: `TEST1-9101` (zero-child completed-via-status Epic: raw `insufficient-data`, effective `complete`/0/0), `TEST1-9102` (completed-via-status Epic with open children, mixed with a normal Epic — weighted effective total across differently-sized Epics), `TEST1-9103` (a Won't Do-closed Epic with real open work credited complete alongside an already fully-done Epic), and `TEST1-9104` (a Duplicate-closed Epic with zero real progress credited fully complete). Trimmed to the same minimal field set as the other representative fixtures (no `aiReview`, no epic `fixVersionSource`/`componentSource`/`pct`/`progress` — unused by any consuming view).
6. **UI/UX evidence and `epicReleaseVersions` fixtures.** `TEST1-9105` (OSAC-6322, Phase 3) mirrors the OSAC-1604/5650 production case: two `[UI]` Epics for the same Feature in different releases (`rhoai-3.4` completed, `rhoai-3.5` not-started), exercising `scopes[]` resolution, the unified Labels filter (including `design-approved`/`be-completed` via `workflowLabelSources`), scope-aware card labels, and Drawer provenance (`basis`/`localBasis`/per-source `labels`) together — `rhoai-3.4`/`rhoai-3.5` were chosen because they already appear on other fixtures' `fixVersions`, so no new Release option needed adding anywhere else. `TEST1-9106` is Closed with no `fixVersions` of its own and `epicReleaseVersions: ["rhoai-3.0"]` sourced only from its child Epic, covering Closed Feature visibility revealed purely via `epicReleaseVersions`; it intentionally omits `uiEvidence`/`uxEvidence` entirely to keep covering the absent-fields default-shape case alongside the new fields. It also carries a raw `resolution` (`Done`), which the OSAC lanes ignore.
7. **Flight Control terminal-outcome fixtures.** `EDM-1003`/`EDM-1004`/`EDM-1005` are versionless Closed Features covering a `completed` (`Done`), a `non-delivery` (`Won't Do`) and an `unknown` (no resolution) `terminalOutcome`; the fixture profile sets `execution.workStatus.terminalOutcomes` and `execution.inventory.closedFeatureVisibility: "all"`.


## Releases — Project execution evidence

`GET /api/modules/releases/execution/evidence?projectId=<id>` reads
`projects/<id>/sources/release-execution/registry.json` through the shared
project publication reader. The response preserves the source envelope
(`projectId`, `state`, `freshness`, `partial`, timestamps and `data`) and adds
`projectDisplayName` from the selected profile. Unknown projects return 404;
missing evidence returns a project-qualified unavailable response. Envelope
and nested data identities must match the selected project.

`data.releases` contains `releaseId`, `version`, tags, GitHub releases, explicit
`execution.workflowRunIds`, `jobIds`, `artifactIds`, and unmatched diagnostics.
`data.workflowRuns`, `jobs`, and `artifacts` retain source IDs, repositories and
source URLs. Execute filters by these published IDs rather than inferring joins
from names or timestamps. Workflow conclusions take precedence over lifecycle
status (`completed` does not imply success). Partial coverage and freshness are
shown explicitly. A release with no linked evidence has unknown execution;
feature completion and product readiness remain unknown.

This is a project-qualified evidence API, not an Execute presentation selector.
There is no `/presentation` endpoint and no profile field that selects a
different Releases Execute screen. `capabilities.releaseExecution` describes
availability of this bounded evidence source only. Example:
`fixtures/releases/project-execution-evidence.json` contains a small collected
Flight Control evidence subset. System Health retains its own Release Execution
evidence view and project-qualified reader.
