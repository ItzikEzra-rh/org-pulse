const { fetchAllJqlResults } = require('../../../../shared/server/jira');
const { validateJqlSafeString } = require('../config');

const TERMINAL_LABELS = [
  'jira-autofix-merged',
  'jira-autofix-rejected',
  'jira-autofix-max-retries',
  'jira-autofix-researched'
];

const TERMINAL_STATES = new Set([
  'autofix-merged', 'autofix-rejected', 'autofix-max-retries', 'autofix-researched'
]);

// Statuses whose issues are no longer actively in the pipeline. Compared
// against the normalized (trimmed, lowercased) Jira status name.
const INACTIVE_STATUSES = new Set([
  'closed', 'resolved', 'done', 'release pending', 'verified', 'on_qa'
]);

// Statuses that count as "closed" for the autofix trigger logic.
const CLOSED_FOR_TRIGGER = new Set([
  'closed', 'resolved', 'done', 'release pending'
]);

// All labels from the jira-autofix triage + autofix pipelines
const TRIAGE_LABELS = [
  'jira-triage-pending',
  'jira-triage-missing-info',
  'jira-triage-not-fixable',
  'jira-triage-stale',
  'jira-triage-external',
  'jira-triage-security-review'
];

const AUTOFIX_LABELS = [
  'jira-autofix',
  'jira-autofix-candidate',
  'jira-autofix-candidate-poc',
  'jira-autofix-pending',
  'jira-autofix-review',
  'jira-autofix-ci-failing',
  'jira-autofix-merged',
  'jira-autofix-rejected',
  'jira-autofix-max-retries',
  'jira-autofix-researched',
  'jira-autofix-blocked',
  'jira-autofix-fork-user-missing'
];

const ALL_PIPELINE_LABELS = [...TRIAGE_LABELS, ...AUTOFIX_LABELS];

const BOT_ACCOUNTS = new Set(['osac-dev-bot']);

function normalizeStatus(status) {
  return (status || '').trim().toLowerCase();
}

/**
 * Whether an issue should be kept in the dataset. Terminal pipeline states
 * (including autofix-researched) are always kept; everything else is dropped
 * when its normalized Jira status is a known inactive status.
 *
 * @param {{ pipelineState?: string|null, status?: string|null }} issue
 * @returns {boolean}
 */
function isActiveIssue(issue) {
  if (issue && TERMINAL_STATES.has(issue.pipelineState)) return true;
  return !INACTIVE_STATUSES.has(normalizeStatus(issue && issue.status));
}

/**
 * Map a Jira issue's pipeline labels to an Org Pulse pipeline state.
 *
 * Labels are checked in three groups, in order:
 *   1. Terminal autofix states: merged, rejected, max-retries, researched.
 *   2. Active autofix states: blocked, ci-failing, review, pending,
 *      fork-user-missing.
 *   3. Triage verdicts: security-review, not-fixable, missing-info,
 *      external, pending.
 *
 * If no label group matches, the jira-autofix trigger labels decide:
 * `jira-autofix`, `jira-autofix-candidate` and `jira-autofix-candidate-poc`
 * mean the bot was asked to fix the ticket. A trigger with an empty or
 * unknown status yields 'unknown'. A trigger with a closed status
 * (closed/resolved/done/release pending) yields 'triage-human-assigned'
 * when a human (non-bot) is assigned, otherwise 'unknown'. A trigger with
 * any other (open) status yields 'triage-human-assigned' when a human is
 * assigned and the status is not New, otherwise 'autofix-ready'.
 *
 * Finally, jira-triage-stale is checked AFTER the trigger block. Stale is a
 * reminder ("No update for 14+ days"), not a verdict: it never overrides a
 * triage verdict or a trigger outcome. It yields 'triage-stale' only when no
 * verdict matched and no trigger label is present. If nothing matched,
 * 'unknown' is returned.
 *
 * "Bot" means the assignee or any contributor (customfield_10466) is in
 * BOT_ACCOUNTS. Progress labels always win over the trigger labels, and
 * triage verdicts beat the human-assigned fallback.
 *
 * @param {string[]} labels - Jira labels on the issue.
 * @param {string} status - Jira status name.
 * @param {string} [assignee] - Assignee display name.
 * @param {string[]} [contributors] - Contributor display names/usernames
 *   from customfield_10466.
 * @returns {string} Pipeline state, e.g. 'autofix-ready' or 'unknown'.
 */
function classifyIssue(labels, status, assignee, contributors = []) {
  const labelSet = new Set(labels);
  const normalized = normalizeStatus(status);
  const contributorList = Array.isArray(contributors) ? contributors : [];
  // Bot identity comes only from the Contributor field. The bot is not
  // expected to be the assignee; an assignee without bot contribution is
  // treated as human-deferred when the status is not New.
  const isBot = contributorList.some(c => BOT_ACCOUNTS.has(c));
  const humanAssignee = Boolean(assignee) && !isBot;

  // Terminal autofix states (check first — most specific)
  if (labelSet.has('jira-autofix-merged')) return 'autofix-merged';
  if (labelSet.has('jira-autofix-rejected')) return 'autofix-rejected';
  if (labelSet.has('jira-autofix-max-retries')) return 'autofix-max-retries';
  if (labelSet.has('jira-autofix-researched')) return 'autofix-researched';
  // Active autofix states (blocked before pending — blocked is added when
  // the bot gets stuck after starting, but pending may not be removed)
  if (labelSet.has('jira-autofix-blocked')) return 'autofix-blocked';
  if (labelSet.has('jira-autofix-ci-failing')) return 'autofix-ci-failing';
  if (labelSet.has('jira-autofix-review')) return 'autofix-review';
  if (labelSet.has('jira-autofix-pending')) return 'autofix-pending';
  if (labelSet.has('jira-autofix-fork-user-missing')) return 'autofix-fork-user-missing';
  // Triage verdicts: security review takes precedence — don't hide the reason code
  if (labelSet.has('jira-triage-security-review')) return 'triage-security-review';
  if (labelSet.has('jira-triage-not-fixable')) return 'triage-not-fixable';
  if (labelSet.has('jira-triage-missing-info')) return 'triage-missing-info';
  if (labelSet.has('jira-triage-external')) return 'triage-external';
  if (labelSet.has('jira-triage-pending')) return 'triage-pending';
  // Trigger labels — jira-autofix is applied when a ticket is queued for the
  // bot; jira-autofix-candidate is applied by the triage bot when it assesses
  // the ticket as auto-fixable; jira-autofix-candidate-poc is the PoC variant.
  const autofixRequested = labelSet.has('jira-autofix') ||
    labelSet.has('jira-autofix-candidate') ||
    labelSet.has('jira-autofix-candidate-poc');
  if (autofixRequested) {
    if (!normalized || normalized === 'unknown') return 'unknown';
    if (CLOSED_FOR_TRIGGER.has(normalized)) {
      return humanAssignee ? 'triage-human-assigned' : 'unknown';
    }
    if (humanAssignee && normalized !== 'new') return 'triage-human-assigned';
    return 'autofix-ready';
  }
  // Stale is a reminder, not a verdict: it is checked only after the trigger
  // block and only yields a state when nothing else matched.
  if (labelSet.has('jira-triage-stale')) return 'triage-stale';
  return 'unknown';
}

function extractContributors(fields) {
  const raw = fields && fields.customfield_10466;
  if (!Array.isArray(raw)) return [];
  return raw
    .map(function(c) {
      if (!c) return null;
      if (typeof c === 'string') return c;
      return c.displayName || c.name || null;
    })
    .filter(Boolean);
}

function processIssue(issue) {
  const labels = issue.fields.labels || [];
  const components = (issue.fields.components || []).map(c => c.name);
  const contributors = extractContributors(issue.fields);

  return {
    key: issue.key,
    summary: issue.fields.summary,
    status: issue.fields.status?.name || 'Unknown',
    issueType: issue.fields.issuetype?.name || 'Unknown',
    priority: issue.fields.priority?.name || 'None',
    created: issue.fields.created,
    updated: issue.fields.updated,
    terminalAt: null,
    labels,
    components,
    assignee: issue.fields.assignee?.displayName || null,
    pipelineState: classifyIssue(labels, issue.fields.status?.name || 'Unknown', issue.fields.assignee?.displayName || null, contributors)
  };
}

function extractTerminalAt(changelog, pipelineState) {
  if (!changelog || !changelog.histories) return null;
  const targetLabel = 'jira-' + pipelineState;
  let latest = null;
  for (const history of changelog.histories) {
    for (const item of history.items) {
      if (item.field !== 'labels') continue;
      const after = item.toString || '';
      if (after.includes(targetLabel)) {
        const ts = new Date(history.created).getTime();
        if (latest === null || ts > latest) latest = ts;
      }
    }
  }
  return latest ? new Date(latest).toISOString() : null;
}

function getLastWeekBounds() {
  const now = new Date();
  const day = now.getUTCDay();
  const diffToMonday = day === 0 ? 6 : day - 1;
  const thisMonday = new Date(Date.UTC(
    now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - diffToMonday
  ));
  const lastMonday = new Date(thisMonday.getTime() - 7 * 24 * 60 * 60 * 1000);
  return { start: lastMonday.getTime(), end: thisMonday.getTime() };
}

function issueTimestamp(issue, _isLastWeek) {
  if (TERMINAL_STATES.has(issue.pipelineState) && issue.terminalAt) {
    return Date.parse(issue.terminalAt);
  }
  return Date.parse(issue.updated);
}

function issueInWindow(issue, windowStart, windowEnd, isLastWeek) {
  const timestamp = issueTimestamp(issue, isLastWeek);
  return timestamp >= windowStart && timestamp < windowEnd;
}

function computeAutofixMetrics(issues, timeWindow) {
  const isLastWeek = timeWindow === 'lastWeek';
  let windowStart, windowEnd;

  if (isLastWeek) {
    const bounds = getLastWeekBounds();
    windowStart = bounds.start;
    windowEnd = bounds.end;
  } else {
    const days = timeWindow === 'week' ? 7 : timeWindow === 'month' ? 30 : 90;
    windowEnd = Date.now();
    windowStart = windowEnd - days * 24 * 60 * 60 * 1000;
  }

  const counts = {};
  let windowTotal = 0;
  let eligibleCount = 0;
  let staleReminders = 0;

  for (const issue of issues) {
    if (!issueInWindow(issue, windowStart, windowEnd, isLastWeek)) continue;
    windowTotal++;
    counts[issue.pipelineState] = (counts[issue.pipelineState] || 0) + 1;
    // Stale is a reminder, not a verdict: count every in-window issue the
    // triage bot flagged as stale, regardless of its classified state.
    if (Array.isArray(issue.labels) && issue.labels.includes('jira-triage-stale')) staleReminders++;
    if (
      issue.pipelineState?.startsWith('autofix-') ||
      (Array.isArray(issue.labels) && (
        issue.labels.includes('jira-autofix') ||
        issue.labels.includes('jira-autofix-candidate') ||
        issue.labels.includes('jira-autofix-candidate-poc')
      ))
    ) {
      eligibleCount++;
    }
  }

  function get(state) { return counts[state] || 0; }

  const autofixStates = {
    ready: get('autofix-ready'),
    pending: get('autofix-pending'),
    review: get('autofix-review'),
    ciFailing: get('autofix-ci-failing'),
    merged: get('autofix-merged'),
    rejected: get('autofix-rejected'),
    maxRetries: get('autofix-max-retries'),
    researched: get('autofix-researched'),
    blocked: get('autofix-blocked'),
    forkUserMissing: get('autofix-fork-user-missing')
  };

  const autofixTotal = Object.values(autofixStates).reduce(function(s, v) { return s + v; }, 0);

  const triageVerdicts = {
    ready: autofixTotal,
    missingInfo: get('triage-missing-info'),
    notFixable: get('triage-not-fixable'),
    stale: get('triage-stale'),
    pending: get('triage-pending'),
    external: get('triage-external'),
    securityReview: get('triage-security-review'),
    humanAssigned: get('triage-human-assigned')
  };

  const triageTotal = autofixTotal + triageVerdicts.missingInfo +
    triageVerdicts.notFixable + triageVerdicts.stale + triageVerdicts.pending +
    triageVerdicts.external + triageVerdicts.securityReview + triageVerdicts.humanAssigned;

  const terminalTotal = autofixStates.merged + autofixStates.rejected + autofixStates.maxRetries;
  const successRate = terminalTotal > 0
    ? Math.round((autofixStates.merged / terminalTotal) * 100)
    : 0;

  const eligibilityRate = windowTotal > 0
    ? Math.round((eligibleCount / windowTotal) * 100)
    : 0;

  return {
    triageTotal,
    triageVerdicts,
    autofixStates,
    autofixTotal,
    terminalTotal,
    successRate,
    windowTotal,
    totalIssues: issues.length,
    eligibleCount,
    eligibilityRate,
    staleReminders
  };
}

// Bucket current pipeline states by the same timestamps used for the summary.
function buildTrendData(issues, timeWindow) {
  const isLastWeek = timeWindow === 'lastWeek';
  const weekCounts = (timeWindow === 'week' || isLastWeek) ? 4 : timeWindow === 'month' ? 8 : 13;
  const MS_PER_WEEK = 7 * 24 * 60 * 60 * 1000;

  const anchor = isLastWeek ? getLastWeekBounds().end : Date.now();

  const buckets = [];
  for (let w = weekCounts - 1; w >= 0; w--) {
    const weekEnd = new Date(anchor - w * MS_PER_WEEK);
    buckets.push({
      date: weekEnd.toISOString().slice(0, 10),
      weekStart: weekEnd.getTime() - MS_PER_WEEK,
      weekEnd: weekEnd.getTime(),
      triaged: 0, autofixed: 0, merged: 0, total: 0,
      review: 0, ciFailing: 0, blocked: 0, maxRetries: 0,
      missingInfo: 0, stale: 0, external: 0, securityReview: 0, humanAssigned: 0
    });
  }

  const earliest = buckets[0].weekStart;
  const latest = buckets[buckets.length - 1].weekEnd;

  for (const issue of issues) {
    const state = issue.pipelineState;
    const ts = issueTimestamp(issue, isLastWeek);

    if (!(ts >= earliest && ts < latest)) continue;

    const bucketIdx = Math.floor((ts - earliest) / MS_PER_WEEK);
    if (bucketIdx < 0 || bucketIdx >= buckets.length) continue;
    const bucket = buckets[bucketIdx];

    bucket.total++;

    const isTriage = state.startsWith('triage-');
    const isAutofix = state.startsWith('autofix-');

    if (isTriage || isAutofix) bucket.triaged++;
    if (isAutofix) bucket.autofixed++;

    if (state === 'autofix-merged') bucket.merged++;
    else if (state === 'autofix-review') bucket.review++;
    else if (state === 'autofix-ci-failing') bucket.ciFailing++;
    else if (state === 'autofix-blocked') bucket.blocked++;
    else if (state === 'autofix-max-retries') bucket.maxRetries++;
    else if (state === 'triage-missing-info') bucket.missingInfo++;
    else if (state === 'triage-stale') bucket.stale++;
    else if (state === 'triage-external') bucket.external++;
    else if (state === 'triage-security-review') bucket.securityReview++;
    else if (state === 'triage-human-assigned') bucket.humanAssigned++;
  }

  return buckets.map(function(b) {
    return {
      date: b.date, triaged: b.triaged, autofixed: b.autofixed,
      merged: b.merged, total: b.total, review: b.review,
      ciFailing: b.ciFailing, blocked: b.blocked, maxRetries: b.maxRetries,
      missingInfo: b.missingInfo, stale: b.stale,
      external: b.external, securityReview: b.securityReview,
      humanAssigned: b.humanAssigned
    };
  });
}

async function fetchAutofixData(jiraRequest, config) {
  const { autofixProjects, autofixExcludedComponents, autofixCreatedAfter } = config;

  for (const p of autofixProjects) {
    validateJqlSafeString(p, 'autofixProjects entry');
  }
  if (autofixExcludedComponents) {
    for (const c of autofixExcludedComponents) {
      validateJqlSafeString(c, 'autofixExcludedComponents entry');
    }
  }
  if (autofixCreatedAfter) {
    validateJqlSafeString(autofixCreatedAfter, 'autofixCreatedAfter');
  }

  const projectClause = autofixProjects.map(p => `"${p}"`).join(', ');
  const labelClause = ALL_PIPELINE_LABELS.map(l => `"${l}"`).join(', ');

  let jql = `project IN (${projectClause}) AND labels IN (${labelClause})`;
  if (autofixExcludedComponents && autofixExcludedComponents.length > 0) {
    const excluded = autofixExcludedComponents.map(c => `"${c}"`).join(', ');
    jql += ` AND (component is EMPTY OR component NOT IN (${excluded}))`;
  }
  if (autofixCreatedAfter) {
    jql += ` AND created >= "${autofixCreatedAfter}"`;
  }
  jql += ' ORDER BY created DESC';

  const fields = 'summary,status,issuetype,priority,created,updated,labels,components,assignee,customfield_10466';
  const rawIssues = await fetchAllJqlResults(jiraRequest, jql, fields);

  // Drop issues that are no longer in the pipeline before spending changelog
  // fetches on them: unclassified ('unknown') and inactive-status issues.
  // Terminal pipeline states are always kept.
  const processed = rawIssues
    .map(processIssue)
    .filter(i => i.pipelineState !== 'unknown' && isActiveIssue(i));

  const terminalIssues = processed.filter(i => TERMINAL_STATES.has(i.pipelineState));
  const BATCH = 10;
  for (let i = 0; i < terminalIssues.length; i += BATCH) {
    const batch = terminalIssues.slice(i, i + BATCH);
    const results = await Promise.allSettled(batch.map(function(issue) {
      return jiraRequest(
        '/rest/api/3/issue/' + encodeURIComponent(issue.key) + '?expand=changelog&fields=labels'
      ).then(function(detail) {
        issue.terminalAt = extractTerminalAt(detail.changelog, issue.pipelineState);
      });
    }));
    for (const r of results) {
      if (r.status === 'rejected') {
        console.error('[autofix] changelog fetch failed:', r.reason?.message || r.reason);
      }
    }
  }

  return processed;
}

module.exports = {
  fetchAutofixData,
  processIssue,
  classifyIssue,
  extractTerminalAt,
  extractContributors,
  isActiveIssue,
  getLastWeekBounds,
  computeAutofixMetrics,
  buildTrendData,
  ALL_PIPELINE_LABELS,
  TRIAGE_LABELS,
  AUTOFIX_LABELS,
  TERMINAL_LABELS,
  TERMINAL_STATES,
  INACTIVE_STATUSES
};
