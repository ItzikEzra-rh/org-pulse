# Autofix Classifier and UI Mapping

How the Org Pulse dashboard classifies Jira issues into pipeline states and
displays them in the UI.

> **Source of truth:**
> `modules/ai-impact/server/jira/autofix-fetcher.js` — `classifyIssue()`.
> Tests: `modules/ai-impact/__tests__/server/autofix-fetcher.test.js`.
> UI rendering: `modules/ai-impact/client/components/AutofixContent.vue`.
> Pipeline guide: `modules/ai-impact/client/views/AIFactoryGuideView.vue`.

---

## 1. Global Jira Query Eligibility

Before any issue enters classification, the `fetchAutofixData()` function
builds a JQL query. Project and pipeline-label filters are always included;
the component-exclusion clause is added only when `autofixExcludedComponents`
is nonempty, and the created-after clause only when `autofixCreatedAfter`
has a value:

| Filter | Source | Default |
|--------|--------|---------|
| **Project scope** | `config.autofixProjects` | `['AIPCC', 'RHOAIENG']` |
| **Pipeline labels** | `ALL_PIPELINE_LABELS` (union of `TRIAGE_LABELS` + `AUTOFIX_LABELS`) | See §2 |
| **Component exclusion** | `config.autofixExcludedComponents` | `['Enclave', 'agentic-sdlc']` |
| **Created-after date** | `config.autofixCreatedAfter` | `null` (no date floor) |

All config values are validated against JQL injection (`validateJqlSafeString`
in `modules/ai-impact/server/config.js`).

**Resulting JQL template:**

```
project IN ("AIPCC", "RHOAIENG")
  AND labels IN ("jira-triage-pending", "jira-triage-missing-info", …all 18 labels…)
  [AND (component IS EMPTY OR component NOT IN ("Enclave", "agentic-sdlc")) — when autofixExcludedComponents is nonempty]
  [AND created >= "<date>" — when autofixCreatedAfter is set]
ORDER BY created DESC
```

Only issues matching this query are fetched; everything else is invisible to
the classifier.

### Label Sets

**Triage labels** (6):

| Jira Label |
|------------|
| `jira-triage-pending` |
| `jira-triage-missing-info` |
| `jira-triage-not-fixable` |
| `jira-triage-stale` |
| `jira-triage-external` |
| `jira-triage-security-review` |

**Autofix labels** (12):

| Jira Label |
|------------|
| `jira-autofix` |
| `jira-autofix-candidate` |
| `jira-autofix-candidate-poc` |
| `jira-autofix-pending` |
| `jira-autofix-review` |
| `jira-autofix-ci-failing` |
| `jira-autofix-merged` |
| `jira-autofix-rejected` |
| `jira-autofix-max-retries` |
| `jira-autofix-researched` |
| `jira-autofix-blocked` |
| `jira-autofix-fork-user-missing` |

After fetching, `fetchAutofixData()` drops issues whose classified
`pipelineState` is `unknown` and non-terminal issues whose normalized status is
inactive (`closed`, `resolved`, `done`, `release pending`, `verified`,
`on_qa`). Terminal-state issues are always kept. Filtering happens before the
changelog (`terminalAt`) fetch, so closed non-terminal issues cost no extra
Jira calls.

**Note:** `no-autofix` is a Jira label recognized by the external bot to
permanently exclude a ticket from triage and autofix. It is **not** in
`ALL_PIPELINE_LABELS`, so issues carrying only `no-autofix` are never fetched
by the dashboard.

---

## 2. Classification Rules — `classifyIssue(labels, status, assignee, contributors = [])`

The classifier applies a strict **first-match** precedence cascade. The first
matching rule wins; later rules are never evaluated for that issue. Status is
compared normalized (trimmed, lowercased). A "bot" is a **contributor**
(`customfield_10466` display name or username) present in `BOT_ACCOUNTS`.
The assignee is not used to detect the bot.

| Priority | pipelineState | Jira Condition | Status Check | Assignee/Contributor Check |
|----------|---------------|----------------|--------------|----------------|
| 1 | `autofix-merged` | `jira-autofix-merged` in labels | — | — |
| 2 | `autofix-rejected` | `jira-autofix-rejected` in labels | — | — |
| 3 | `autofix-max-retries` | `jira-autofix-max-retries` in labels | — | — |
| 4 | `autofix-researched` | `jira-autofix-researched` in labels | — | — |
| 5 | `autofix-blocked` | `jira-autofix-blocked` in labels | — | — |
| 6 | `autofix-ci-failing` | `jira-autofix-ci-failing` in labels | — | — |
| 7 | `autofix-review` | `jira-autofix-review` in labels | — | — |
| 8 | `autofix-pending` | `jira-autofix-pending` in labels | — | — |
| 9 | `autofix-fork-user-missing` | `jira-autofix-fork-user-missing` in labels | — | — |
| 10 | `triage-security-review` | `jira-triage-security-review` in labels | — | — |
| 11 | `triage-not-fixable` | `jira-triage-not-fixable` in labels | — | — |
| 12 | `triage-missing-info` | `jira-triage-missing-info` in labels | — | — |
| 13 | `triage-external` | `jira-triage-external` in labels | — | — |
| 14 | `triage-pending` | `jira-triage-pending` in labels | — | — |
| 15 | *(trigger logic)* | `jira-autofix` \|\| `jira-autofix-candidate` \|\| `jira-autofix-candidate-poc` in labels | see below | see below |
| 16 | `triage-stale` | `jira-triage-stale` in labels (only when no verdict matched and no trigger label is present) | — | — |
| — | `unknown` | No rule matched, or trigger with empty/unknown status | — | — |

Trigger-label outcomes (priority 15), evaluated only when no triage verdict
matched. When a trigger label is present the trigger block always decides —
including `unknown`; `jira-triage-stale` is not consulted in that case:

| Condition | Result |
|-----------|--------|
| status empty or `unknown` | `unknown` |
| status in {`closed`, `resolved`, `done`, `release pending`} and a human (non-bot) assignee | `triage-human-assigned` |
| status in {`closed`, `resolved`, `done`, `release pending`} otherwise | `unknown` |
| any other (open) status, human assignee, status not `new` | `triage-human-assigned` |
| otherwise (any open status) | `autofix-ready` |

### Design Properties

- **Earlier rules shadow later ones.** An issue with both
  `jira-autofix-blocked` and `jira-triage-stale` classifies as
  `autofix-blocked` (priority 5), never `triage-stale` (priority 16).

- **Terminal states first.** Rules 1–4 are terminal autofix outcomes checked
  before any active or triage state, ensuring finality.

- **Blocked before pending.** Rule 5 (`autofix-blocked`) is checked before
  rule 8 (`autofix-pending`). The bot may add `jira-autofix-blocked` after
  starting work without removing `jira-autofix-pending`.

- **`autofix-ready` is not status-New-specific.** A trigger with any open
  status and no human assignee classifies as `autofix-ready` — not only
  status `New`. A `New` status with a human assignee also yields
  `autofix-ready`.

- **Closed-ish statuses yield `triage-human-assigned` or `unknown`.**
  Trigger with `closed`/`resolved`/`done`/`release pending` and a human
  assignee shows as deferred to human; otherwise `unknown`. (`verified` and
  `on_qa` count as inactive for filtering but are treated as open by the
  trigger logic.)

- **`triage-security-review` beats the trigger and human-assigned.** Rule 10
  is evaluated before the trigger logic, so a security-flagged issue shows as
  security review, not deferred to human.

- **Triage verdicts beat human-assigned.** All triage-verdict rules (10–14)
  run before the trigger logic, so e.g. missing-info wins over a human
  assignee.

- **Stale is a reminder, not a verdict.** `jira-triage-stale` is checked only
  after the trigger block (rule 16), and only when no trigger label is present
  at all. It never overrides a triage verdict or a trigger outcome:
  stale + missing-info → `triage-missing-info`; stale + trigger with status
  `New` → `autofix-ready`; stale + trigger with open status and a human
  assignee → `triage-human-assigned`; stale + trigger with closed status and
  no human → `unknown`. It yields `triage-stale` only when no verdict matched
  and no trigger label is present. In the UI it additionally appears as a
  small `stale` reminder badge next to the pipeline-state badge for issues
  carrying `jira-triage-stale` whose `pipelineState` is not `triage-stale`.

- **`triage-human-assigned` is synthetic.** No Jira label maps to it directly.
  It is derived from a trigger label + non-empty assignee + no bot contributor.
  The bot is not expected to be the assignee; an assignee is treated as human
  unless `osac-dev-bot` appears in the Contributor field.

---

## 3. Bot Account Exclusion

The `BOT_ACCOUNTS` set controls which contributors are treated as the bot:

```js
const BOT_ACCOUNTS = new Set(['osac-dev-bot']);
```

The check uses the Contributor field (`customfield_10466` `displayName` or
`name`), not Jira `accountId`, and not the assignee. If any contributor is a
bot, the issue counts as bot-worked regardless of assignee. An issue with
`jira-autofix`, an assignee, and an open non-`New` status classifies as
`triage-human-assigned` unless the bot is a contributor. The bot is not
expected to be the assignee.

---

## 4. Pipeline State → UI Label Mapping

`AutofixContent.vue` defines the `STATE_OPTIONS` array that maps each
`pipelineState` to a human-readable UI label. The table also shows the CSS
color class used for badges.

| pipelineState | UI Label | Badge Color |
|---------------|----------|-------------|
| `triage-pending` | AI Assessing | gray |
| `triage-missing-info` | Missing Info | yellow |
| `triage-not-fixable` | Not AI-Fixable | red |
| `triage-stale` | Stale | gray |
| `triage-external` | External Reporter | purple |
| `triage-security-review` | Security Review | rose |
| `triage-human-assigned` | Deferred to Human | cyan |
| `autofix-ready` | Queued for AI | indigo |
| `autofix-pending` | AI Working | indigo |
| `autofix-review` | AI Fix Under Review | blue |
| `autofix-ci-failing` | AI Fix CI Failing | orange |
| `autofix-merged` | AI Fix Merged | green |
| `autofix-rejected` | AI Fix Rejected | red |
| `autofix-max-retries` | AI Max Retries | orange |
| `autofix-researched` | AI Researched | teal |
| `autofix-blocked` | AI Blocked | yellow |
| `autofix-fork-user-missing` | Fork Not Installed | amber |
| `unknown` | *(raw state string)* | gray |

**Stale reminder badge.** Independent of the pipeline-state badge, the issue
table renders a small amber `stale` badge next to the state badge whenever an
issue's labels include `jira-triage-stale` and its `pipelineState` is not
`triage-stale`. Tooltip: `No update for 14+ days`. It is not shown for
stale-only issues — their state badge already reads **Stale**. The Triage
Outcomes panel additionally shows an `N flagged` note next to the Stale legend
entry, where `N` is `staleReminders` (see §11) — the number of in-window
issues carrying the stale label, including those in other states. The note is
visible on the Stale legend row, which itself only renders when the stale
verdict count is greater than zero.

---

## 5. "Entered Autofix" Aggregate

The "Triage Outcomes" panel in the UI shows an **Entered Autofix** segment.
This is the count of all issues whose `pipelineState` starts with `autofix-`
(all 10 autofix states combined) — every issue that reached any autofix state
in the window, not the current queue. It equals `triageVerdicts.ready` in the
metrics object, which is set to `autofixTotal` — the sum of all
`autofixStates.*` counts:

```
Entered Autofix = autofix-ready + autofix-pending + autofix-review
                + autofix-ci-failing + autofix-merged + autofix-rejected
                + autofix-max-retries + autofix-researched + autofix-blocked
                + autofix-fork-user-missing
```

This aggregate tells you how many triaged issues were deemed suitable for the
autofix pipeline, regardless of their current position within it.

---

## 6. Eligibility Rate

The eligibility rate is a separate metric showing what fraction of all issues
in the time window were ever considered for autofix. It uses a **union**
definition:

```
eligible = issues with autofix-* pipelineState
         OR issues carrying jira-autofix, jira-autofix-candidate or
            jira-autofix-candidate-poc (regardless of state)
eligibilityRate = round(eligible / windowTotal * 100)
```

This means `eligibleCount` can exceed `autofixTotal`. An issue with
`jira-autofix` label but `pipelineState = 'triage-pending'` counts as
eligible (the label indicates autofix intent) but not as part of
`autofixTotal` (its state is triage, not autofix).

---

## 7. Multiple-Label Precedence Examples

These examples are validated by the test suite:

| Labels on Issue | Status | Assignee | Classified As | Why |
|-----------------|--------|----------|---------------|-----|
| `jira-autofix-merged`, `jira-autofix-review`, `jira-autofix` | any | any | `autofix-merged` | Rule 1 fires first |
| `jira-autofix-pending`, `jira-autofix-blocked` | any | any | `autofix-blocked` | Rule 5 beats rule 8 |
| `jira-triage-not-fixable`, `jira-triage-security-review` | any | any | `triage-security-review` | Rule 10 beats rule 11 |
| `jira-autofix`, `jira-triage-security-review` | Open | Jane Doe | `triage-security-review` | Rule 10 beats the trigger logic |
| `jira-autofix`, `jira-triage-missing-info` | In Progress | Jane Doe | `triage-missing-info` | Triage verdicts (rule 12) beat human-assigned |
| `jira-triage-stale`, `jira-triage-missing-info` | any | any | `triage-missing-info` | Triage verdict (rule 12) beats stale (rule 16) |
| `jira-triage-stale`, `jira-triage-not-fixable` | any | any | `triage-not-fixable` | Triage verdict (rule 11) beats stale (rule 16) |
| `jira-triage-stale`, `jira-triage-security-review` | any | any | `triage-security-review` | Triage verdict (rule 10) beats stale (rule 16) |
| `jira-triage-stale`, `jira-triage-pending` | any | any | `triage-pending` | Triage verdict (rule 14) beats stale (rule 16) |
| `jira-autofix`, `jira-triage-stale` | New | any | `autofix-ready` | Stale (rule 16) never overrides the trigger |
| `jira-autofix`, `jira-triage-stale` | In Progress | Jane Doe | `triage-human-assigned` | Stale (rule 16) never overrides the trigger |
| `jira-autofix`, `jira-triage-stale` | Closed | *(none)* | `unknown` | Trigger with closed status, no human → `unknown`; stale not consulted |
| `jira-autofix-review` | In Progress | Jane Doe | `autofix-review` | Autofix sub-state labels (rule 7) beat human-assigned |
| `jira-autofix` | New | any | `autofix-ready` | Trigger + open status, no human assignee |
| `jira-autofix` | In Progress | Jane Doe | `triage-human-assigned` | Open status, human assignee, not New |
| `jira-autofix` | In Progress | osac-dev-bot | `triage-human-assigned` | Assignee present, bot is not a contributor |
| `jira-autofix` | In Progress | *(none)* | `autofix-ready` | Trigger with open status, no human assignee |
| `jira-autofix` | Closed | *(none)* | `unknown` | Closed status, no human assignee |
| `jira-autofix` | Closed | Jane Doe | `triage-human-assigned` | Closed status with human assignee |
| `jira-autofix-candidate-poc` | New | *(none)* | `autofix-ready` | candidate-poc is a trigger like jira-autofix |
| `jira-triage-stale` | Open | Jane Doe | `triage-stale` | Rule 16: only when no verdict matched and no trigger label is present (assignee is irrelevant) |

---

## 8. Time-Window Filtering and `terminalAt`

### All Windows (week, month, 3months, lastWeek)

Issues are bucketed by timestamp and counted under their current pipeline
state. For **terminal states** (`autofix-merged`, `autofix-rejected`,
`autofix-max-retries`, `autofix-researched`), the `terminalAt` timestamp is
used when present, in every window — not only Last Week:

```
if (TERMINAL_STATES.has(pipelineState) && terminalAt) {
  // bucket by terminalAt
} else {
  // bucket by updated
}
```

Non-terminal issues always bucket by Jira `updated`. A later Jira edit can
move an issue into a more recent bucket. Each bucket includes its start and
excludes its end.

### Last Week Window

The `lastWeek` time window uses Monday-to-Monday UTC boundaries
(`getLastWeekBounds()`); everything else behaves like the other windows.

`terminalAt` is extracted from the Jira changelog by `extractTerminalAt()`.
It finds the latest `labels` field change event where the terminal label
(e.g., `jira-autofix-merged`) appears in the `toString` value. This allows
the view to show issues that were *resolved* last week, even if
they were *created* months earlier.

For non-terminal issues, `updated` is used.

### Changelog Fetching

Issues are filtered first: `unknown` pipeline states and non-terminal issues
with inactive statuses (`closed`, `resolved`, `done`, `release pending`,
`verified`, `on_qa`) are dropped. Terminal-state issues have their changelogs
fetched in batches of 10 (`Promise.allSettled`). A failed changelog fetch
logs a warning and leaves `terminalAt: null`, so the issue is bucketed by
`updated`.

---

## 9. Current Key-Based Jira Drill-Down Links

When a user clicks on a segment in the Triage Outcomes or Autofix Breakdown
bars, the UI opens a Jira issue navigator link. These links use
**`key IN (...)`** JQL — listing the exact issue keys that match the segment.

```js
function buildKeysJql(matchFn) {
  const keys = timeFilteredIssues.value.filter(matchFn).map(i => i.key)
  const jql = `key IN (${keys.map(k => `"${k}"`).join(', ')}) ORDER BY updated DESC`
  return `${host}/issues/?jql=${encodeURIComponent(jql)}`
}
```

### Why Key-Based

The key-based approach was adopted to fix count mismatches between the
dashboard and Jira drill-down results. Because `classifyIssue()` uses
first-match precedence across labels, status, and assignee, a single Jira
label query (e.g., `labels = "jira-autofix-pending"`) can return issues that
the classifier places in a *different* state due to a higher-priority label
also being present. Key-based JQL guarantees the drill-down shows exactly the
issues the dashboard counted.

### Trade-offs

- **Pros:** Exact match with dashboard counts; no precedence bugs; works for
  synthetic states like `triage-human-assigned`.
- **Cons:** URLs can be long for large segments; the link is a snapshot of the
  current data, not a live Jira query.

---

## 10. Dynamic JQL Feasibility

A feasibility analysis determined that **all 17 pipelineState values are
logically expressible** as precedence-aware JQL using standard Jira Cloud
operators. Each state's JQL would include a base label condition plus
`labels NOT IN (...)` clauses to exclude all higher-priority labels. For
`triage-stale` the base condition additionally excludes the trigger labels
(`jira-autofix`, `jira-autofix-candidate`, `jira-autofix-candidate-poc`),
matching its rule 16 placement after the trigger block. The
`triage-human-assigned` state requires the most complex query (combining label
presence, status inequality, non-empty assignee, and bot-account exclusion via
`accountId`).

### What Works

For any state at priority *N*, the JQL structure is:

```
<base condition for state N>
AND labels NOT IN (<labels for all states with priority < N>)
AND <De Morgan exclusions for cross-field conditions at priorities < N>
```

The Jira Cloud operators needed (`labels NOT IN`, `status != "X"`,
`assignee IS NOT EMPTY`, `assignee != "accountId"`, `OR` in parentheses) are
all supported.

### Known Exception

The `terminalAt`-based bucketing for terminal states cannot be expressed in
JQL. Jira has no operator for "the date a specific label was added." For all
time windows, key-based JQL remains the only correct approach for
terminal-state segments.

### Bot Account Identifier

The `triage-human-assigned` state depends on the Contributor custom field
(`customfield_10466`) to exclude bot-worked issues. Jira JQL cannot express
that reliably with an assignee `accountId` comparison, so key-based JQL remains
the correct drill-down for this state.

### Current Status

Dynamic JQL is **not currently implemented**. The dashboard uses key-based
JQL for all drill-down links. The feasibility analysis confirms it is
*possible* as a future enhancement for standard time windows, with key-based
fallback retained for the `lastWeek` terminal-state case.

---

## 11. Metrics Computation

`computeAutofixMetrics(issues, timeWindow)` produces the metrics object
consumed by the UI:

| Metric | Formula |
|--------|---------|
| `windowTotal` | Issues in the time window |
| `triageTotal` | All issues with `triage-*` or `autofix-*` pipelineState |
| `triageVerdicts.ready` | = `autofixTotal` (all `autofix-*` states combined) |
| `triageVerdicts.missingInfo` | Issues with `triage-missing-info` |
| `triageVerdicts.notFixable` | Issues with `triage-not-fixable` |
| `triageVerdicts.stale` | Issues with `triage-stale` |
| `triageVerdicts.pending` | Issues with `triage-pending` |
| `triageVerdicts.external` | Issues with `triage-external` |
| `triageVerdicts.securityReview` | Issues with `triage-security-review` |
| `triageVerdicts.humanAssigned` | Issues with `triage-human-assigned` |
| `autofixStates.ready` | Issues with `autofix-ready` |
| `autofixStates.pending` | Issues with `autofix-pending` |
| `autofixStates.review` | Issues with `autofix-review` |
| `autofixStates.ciFailing` | Issues with `autofix-ci-failing` |
| `autofixStates.merged` | Issues with `autofix-merged` |
| `autofixStates.rejected` | Issues with `autofix-rejected` |
| `autofixStates.maxRetries` | Issues with `autofix-max-retries` |
| `autofixStates.researched` | Issues with `autofix-researched` |
| `autofixStates.blocked` | Issues with `autofix-blocked` |
| `autofixStates.forkUserMissing` | Issues with `autofix-fork-user-missing` |
| `successRate` | `round(merged / (merged + rejected + maxRetries) * 100)` |
| `eligibleCount` | Union: `autofix-*` state OR `jira-autofix`/`jira-autofix-candidate`/`jira-autofix-candidate-poc` label |
| `eligibilityRate` | `round(eligibleCount / windowTotal * 100)` |
| `staleReminders` | In-window issues whose labels include `jira-triage-stale`, regardless of pipelineState. Backs the `N flagged` note on the Stale legend row. |

`staleReminders` deliberately differs from `triageVerdicts.stale`: the
verdict count is the number of issues whose first-match state is
`triage-stale` (rule 16, stale-only issues), while `staleReminders` counts
the stale label on *every* in-window issue, including those decided by a
verdict or the trigger block (e.g. stale + missing-info → `triage-missing-info`).
When filters are active the client recomputes both from the filtered issue
set; without filters the server-provided values are served as-is.

---

## References

- **Classifier source:** `modules/ai-impact/server/jira/autofix-fetcher.js`
- **Classifier tests:** `modules/ai-impact/__tests__/server/autofix-fetcher.test.js`
- **UI component:** `modules/ai-impact/client/components/AutofixContent.vue`
- **Pipeline guide (Jira labels):** `modules/ai-impact/client/views/AIFactoryGuideView.vue`
- **Config defaults:** `modules/ai-impact/server/config.js`
- **Data format notes:** `docs/DATA-FORMATS.md` (AutoFix snapshot freshness section)
- **Autofix tab plan:** `AUTOFIX-TAB-PLAN.md` (team-tracker integration design)
