const { test, expect } = require('@playwright/test');
const { DEFAULT_PAGE_WAIT_TIME } = require('./constants');
const { setupErrorTracking, mockProjectRoster, logCapturedErrors, pageHasContent, pageLoadComplete, mainContentIsVisible } = require('./helpers');

/**
 * Integration tests for AI Impact module
 *
 * These tests verify:
 * - Module loads and renders correctly
 * - Data fetching and display works
 * - Navigation within the module functions
 * - API integration is functional
 *
 * Tag: @ai-impact
 * Usage: npx playwright test --grep @ai-impact
 */

test.describe('AI Impact Module @ai-impact', () => {
  test.beforeEach(async ({ page }) => {
    setupErrorTracking(page);
  });

  test.afterEach(async ({ page }, testInfo) => {
    logCapturedErrors(page, testInfo);
  });

  test('should fetch data from AI Impact API endpoints', async ({ page }) => {
    // Monitor network requests
    const apiRequests = [];
    page.on('request', request => {
      if (request.url().includes('/api/modules/ai-impact')) {
        apiRequests.push({
          url: request.url(),
          method: request.method()
        });
      }
    });

    // Navigate to PRD Review (a data-driven view that makes API calls)
    // The default landing page (AI Factory Guide) is static and has no API calls
    await page.goto('/#/ai-impact/prd-review');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    // Verify that API requests were made to the AI Impact endpoints
    // In demo mode, these should still be called and return fixture data
    expect(apiRequests.length).toBeGreaterThan(0);
    console.log(`AI Impact API requests: ${apiRequests.length}`);
    apiRequests.forEach(req => {
      console.log(`  ${req.method} ${req.url}`);
    });

    expect(page.errors).toHaveLength(0);
  });

});

/**
 * Disabled Menu Items
 * 
 * Verify that disabled components display as non-clickable, disabled (aka 
 * "greyed out") options.
 */
test.describe('AI Impact Disabled Menu Items @ai-impact', () => {
  test.beforeEach(async ({ page }) => {
    setupErrorTracking(page);
  });

  test.afterEach(async ({ page }, testInfo) => {
    logCapturedErrors(page, testInfo);
  });

  // Helper to test a disabled menu item
  async function testDisabledMenuItem(page, itemLabel) {
    await page.goto('/#/ai-impact/ai-factory-guide');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    // Find the disabled item in the navigation by its title (display text)
    // Navigation items are rendered as buttons in the sidebar
    const navItem = page.locator('aside nav button').filter({ hasText: itemLabel });
    const count = await navItem.count();
    expect(count).toBeGreaterThan(0);
    const disabledItem = navItem.first();

    // Verify it's disabled (check for disabled attribute, aria-disabled, or
    // opacity/cursor styling)
    const isAriaDisabled = await disabledItem.getAttribute('aria-disabled');
    const hasDisabledClass = await disabledItem.evaluate(el => {
      const classes = el.className || '';
      // Common patterns for disabled items: opacity, cursor, pointer-events
      return classes.includes('disabled') ||
             classes.includes('opacity-') ||
             window.getComputedStyle(el).cursor === 'not-allowed' ||
             window.getComputedStyle(el).pointerEvents === 'none';
    });

    // At least one disabled indicator should be present
    const isDisabled = isAriaDisabled === 'true' || hasDisabledClass;
    expect(isDisabled).toBe(true);

    // Verify it's truly non-interactive by attempting to click
    // and ensure navigation doesn't occur
    const urlBeforeClick = page.url();
    await disabledItem.click({ force: true }).catch(() => {
      // Click might fail if pointer-events: none, that's expected
    });
    await page.waitForTimeout(500);

    // Verify the URL hasn't changed (i.e., no navigation occurred)
    const urlAfterClick = page.url();
    expect(urlAfterClick).toBe(urlBeforeClick);

    expect(page.errors).toHaveLength(0);
  }

  test('Implementation menu item should be disabled', async ({ page }) => {
    await testDisabledMenuItem(page, 'Implementation');
  });

  test('Security Review menu item should be disabled', async ({ page }) => {
    await testDisabledMenuItem(page, 'Security Review');
  });

  test('Documentation opens the selected project and shows absent publication honestly', async ({ page }) => {
    await mockProjectRoster(page, 'flightctl');
    const designDocsProjects = [];
    page.on('request', request => {
      const url = new URL(request.url());
      if (url.pathname === '/api/modules/ai-impact/project-design-docs') {
        designDocsProjects.push(url.searchParams.get('projectId'));
      }
    });

    await page.goto('/#/ai-impact/ai-factory-guide?projectId=flightctl');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    const documentationItem = page.locator('aside nav button').filter({ hasText: 'Documentation' }).first();
    await expect(documentationItem).toBeVisible();
    expect(await documentationItem.getAttribute('aria-disabled')).not.toBe('true');
    await documentationItem.click();
    await page.waitForLoadState('networkidle');
    await expect(page.getByRole('heading', { name: 'Design Documentation' })).toBeVisible();
    await expect(page.getByText('Design-docs evidence unavailable')).toBeVisible();
    await expect(page.getByText('No design-docs publication for this project yet')).toBeVisible();
    expect(designDocsProjects).toContain('flightctl');
    // The app logs the publication's 404 response, but handles it as the designed unavailable state.
    expect(page.errors.filter(error => error.type === 'pageerror')).toHaveLength(0);
  });

  test('Build & Release menu item should be disabled', async ({ page }) => {
    await testDisabledMenuItem(page, 'Build & Release');
  });

});

/**
 * Active Components
 * 
 * Verify each major view (aka menu item) in the AI Impact module loads with
 * meaningful content
 */
test.describe('AI Impact Views @ai-impact', () => {
  test.beforeEach(async ({ page }) => {
    setupErrorTracking(page);
  });

  test.afterEach(async ({ page }, testInfo) => {
    logCapturedErrors(page, testInfo);
  });

  // Helper to navigate and verify a view loads with content
  async function testView(page, viewId, viewName) {
    await page.goto(`/#/ai-impact/${viewId}`);
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    // Before we verify content, we need to verify the overall view loads
    const mainContentVisible = await mainContentIsVisible(page);
    expect(mainContentVisible).toBe(true);

    // Verify the view has rendered some meaningful content by checking for
    // data-bearing elements (not just empty containers or placeholders)
    const hasContent = await pageHasContent(page);
    expect(hasContent).toBe(true);

    // Verify we're not stuck in an infinite loading state
    const pageHasFinishedLoading = await pageLoadComplete(page);
    expect(pageHasFinishedLoading).toBe(true);
    if (page.errors.length > 0) {
      console.error(`${viewName} errors:`, page.errors);
    }

    expect(page.errors).toHaveLength(0);
  }

  // AssessmentGuideModal auto-opens on first visit to PRD/Design Review (empty
  // localStorage) and its backdrop intercepts clicks on the list underneath;
  // seed the dismissal flag so tests can interact with the view itself.
  async function skipFirstVisitGuide(page) {
    await page.addInitScript(() => localStorage.setItem('ai-impact-guide-dismissed', 'true'));
  }

  test('should load AI Factory Guide view', async ({ page }) => {
    await testView(page, 'ai-factory-guide', 'AI Factory Guide');
  });

  test('should load PRD Review view', async ({ page }) => {
    await testView(page, 'prd-review', 'PRD Review');
  });

  test('should load Design Review view', async ({ page }) => {
    await testView(page, 'design-review', 'Design Review');
  });

  test('PRD Review shows Review Status filter and Signed Off metric', async ({ page }) => {
    await page.goto('/#/ai-impact/prd-review');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    const reviewStatusFilter = page.locator('select').filter({ hasText: 'All Review Status' });
    await expect(reviewStatusFilter).toBeVisible();
    // Shared option list with Design Review (PRD sign-off never yields Flagged, but the
    // dropdown carries the same four options on both tabs).
    await expect(reviewStatusFilter.locator('option')).toHaveText(['All Review Status', 'Approved', 'Awaiting Sign-off', 'Flagged']);

    await expect(page.getByText('Signed Off')).toBeVisible();

    expect(page.errors).toHaveLength(0);
  });

  test('PRD Review shows the PRD List header and AI provenance badges above the title', async ({ page }) => {
    await page.goto('/#/ai-impact/prd-review');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    await expect(page.getByText('PRD List')).toBeVisible();
    // Demo fixtures include PRDs in every AI-involvement state. Scope to <span> so this
    // doesn't match the (hidden) filter dropdown's identically-worded <option> elements.
    await expect(page.locator('span:text-is("AI Created")').first()).toBeVisible();
    await expect(page.locator('span:text-is("AI Review")').first()).toBeVisible();

    // "Artifact" (does the PRD exist at all) is distinct from "Review Status" (human sign-off)
    const artifactFilter = page.locator('select').filter({ hasText: 'All PRD' });
    await expect(artifactFilter).toBeVisible();
    await expect(artifactFilter.locator('option')).toHaveText(['All PRD', 'Has PRD', 'Missing PRD']);

    expect(page.errors).toHaveLength(0);
  });

  test('PRD Review and Design Review share the same filter bar (AI Involvement, Review Status, Artifact)', async ({ page }) => {
    // "All AI" is also a substring of the AI-Verdict select's "All AI Verdicts" default
    // option, so match on the exact default-option text rather than a loose hasText.
    function selectByDefaultOptionText(text) {
      return page.locator('select').filter({ has: page.locator(`option[value="all"]:text-is("${text}")`) });
    }

    await page.goto('/#/ai-impact/prd-review');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);
    const prdInvolvement = selectByDefaultOptionText('All AI');
    await expect(prdInvolvement.locator('option')).toHaveText(['All AI', 'Created & Review', 'AI Created', 'AI Review', 'No AI']);

    await page.goto('/#/ai-impact/design-review');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);
    const designInvolvement = selectByDefaultOptionText('All AI');
    await expect(designInvolvement.locator('option')).toHaveText(['All AI', 'Created & Review', 'AI Created', 'AI Review', 'No AI']);

    const designArtifact = selectByDefaultOptionText('All Design');
    await expect(designArtifact.locator('option')).toHaveText(['All Design', 'Has Design', 'Missing Design']);

    expect(page.errors).toHaveLength(0);
  });

  test('PRD Review Assignee filter narrows the PRD list, with Unassigned selectable', async ({ page }) => {
    await page.route('**/api/modules/ai-impact/features**', async route => {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ lastSyncedAt: null, totalFeatures: 0, features: {} }) });
    });
    await page.route('**/api/modules/ai-impact/rfe-data**', async route => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          fetchedAt: '2026-04-19T12:00:00Z',
          jiraHost: 'https://redhat.atlassian.net',
          metrics: { createdPct: 0, createdChange: 0, trend: 'stable', revisedCount: 0, priorRevisedCount: 0, windowTotal: 2, totalRFEs: 2 },
          trendData: [],
          breakdown: [],
          pipelineFriction: { needsAttentionPct: 0, needsAttentionChange: 0, needsAttentionTrend: 'stable', feasibilityBlockedPct: 0, feasibilityBlockedChange: 0, feasibilityBlockedTrend: 'stable' },
          issues: [
            {
              key: 'EP-201', summary: 'PRD assigned to Alice', status: 'Open', priority: 'Major',
              created: '2026-04-01T00:00:00.000Z', creatorDisplayName: 'Alice', aiInvolvement: 'created',
              components: [], jiraAssignee: 'Alice'
            },
            {
              key: 'EP-202', summary: 'PRD with no assignee', status: 'Open', priority: 'Major',
              created: '2026-04-01T00:00:00.000Z', creatorDisplayName: 'Bob', aiInvolvement: 'none',
              components: [], jiraAssignee: null
            }
          ]
        })
      });
    });

    await skipFirstVisitGuide(page);
    await page.goto('/#/ai-impact/prd-review');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    await expect(page.getByText('PRD assigned to Alice')).toBeVisible();
    await expect(page.getByText('PRD with no assignee')).toBeVisible();

    await page.getByRole('button', { name: 'All Assignees' }).click();
    await page.locator('label', { hasText: 'Unassigned' }).locator('input[type="checkbox"]').check();
    await page.waitForTimeout(500);

    await expect(page.getByText('PRD with no assignee')).toBeVisible();
    await expect(page.getByText('PRD assigned to Alice')).not.toBeVisible();

    expect(page.errors).toHaveLength(0);
  });

  test('Design Review shows a Design List header and page title, matching PRD Review', async ({ page }) => {
    await page.goto('/#/ai-impact/design-review');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    await expect(page.getByRole('heading', { name: 'Design Review', exact: true })).toBeVisible();
    await expect(page.getByText('Design List')).toBeVisible();

    // Design cards mirror PRD: cards with a design doc carry an AI-provenance pill
    // in the title row (demo fixtures include a scored feature -> "AI Review"). Scope to
    // <span> so this doesn't match the filter dropdown's identically-worded <option>.
    await expect(page.locator('span:text-is("AI Review")').first()).toBeVisible();

    expect(page.errors).toHaveLength(0);
  });

  test('the no-artifact badge is aligned: "Missing PRD" on PRD, "Missing Design" on Design', async ({ page }) => {
    await page.goto('/#/ai-impact/prd-review');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);
    // PRDs with no PR render the "Missing PRD" pill (demo fixtures include these). Scope to
    // <span> so this doesn't match the Artifact filter's identically-worded <option>.
    await expect(page.locator('span:text-is("Missing PRD")').first()).toBeVisible();

    await page.goto('/#/ai-impact/design-review');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);
    // Features with no design doc render the mirrored "Missing Design" pill.
    await expect(page.locator('span:text-is("Missing Design")').first()).toBeVisible();

    expect(page.errors).toHaveLength(0);
  });

  test('Design Review view loads data from unified store', async ({ page }) => {
    // Monitor API requests — Design Review reads from ai-impact/features
    // which internally reads from the releases execution store
    const apiResponses = [];
    page.on('response', response => {
      if (response.url().includes('/api/modules/ai-impact/features')) {
        apiResponses.push({
          url: response.url(),
          status: response.status()
        });
      }
    });

    await page.goto('/#/ai-impact/design-review');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    // Verify the features API was called and returned data
    const featuresResponse = apiResponses.find(r =>
      r.url.endsWith('/features') || r.url.includes('/features?')
    );
    expect(featuresResponse).toBeDefined();
    expect(featuresResponse.status).toBe(200);

    expect(page.errors).toHaveLength(0);
  });

  test('Design Review fix version filter narrows the feature list', async ({ page }) => {
    await page.route('**/api/modules/ai-impact/features**', async route => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          lastSyncedAt: '2026-04-19T12:00:00Z',
          totalFeatures: 2,
          features: {
            'OSAC-FV1': {
              key: 'OSAC-FV1', title: 'Feature with a fix version', priority: 'Major',
              humanReviewStatus: 'awaiting-review', recommendation: 'approve',
              components: [], fixVersions: ['0.5']
            },
            'OSAC-FV2': {
              key: 'OSAC-FV2', title: 'Feature with no fix version', priority: 'Major',
              humanReviewStatus: 'awaiting-review', recommendation: 'approve',
              components: [], fixVersions: []
            }
          }
        })
      });
    });

    await page.goto('/#/ai-impact/design-review');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    const fixVersionSelect = page.locator('select').filter({
      has: page.locator('option', { hasText: 'All Fix Versions' })
    });
    await expect(fixVersionSelect).toBeVisible();
    await expect(page.getByText('Feature with a fix version')).toBeVisible();
    await expect(page.getByText('Feature with no fix version')).toBeVisible();

    await fixVersionSelect.selectOption({ label: '0.5' });
    await expect(page.getByText('Feature with a fix version')).toBeVisible();
    await expect(page.getByText('Feature with no fix version')).not.toBeVisible();

    await fixVersionSelect.selectOption({ label: 'Unassigned' });
    await expect(page.getByText('Feature with no fix version')).toBeVisible();
    await expect(page.getByText('Feature with a fix version')).not.toBeVisible();

    expect(page.errors).toHaveLength(0);
  });

  test('Design Review Assignee filter narrows the feature list (OR within category, AND with other filters)', async ({ page }) => {
    await page.route('**/api/modules/ai-impact/features**', async route => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          lastSyncedAt: '2026-04-19T12:00:00Z',
          totalFeatures: 3,
          features: {
            'OSAC-A1': {
              key: 'OSAC-A1', title: 'Alice Core feature', priority: 'Major',
              humanReviewStatus: 'awaiting-review', recommendation: 'approve',
              components: ['Core'], fixVersions: [], assignee: 'Alice'
            },
            'OSAC-A2': {
              key: 'OSAC-A2', title: 'Bob UI feature', priority: 'Major',
              humanReviewStatus: 'awaiting-review', recommendation: 'approve',
              components: ['UI'], fixVersions: [], assignee: 'Bob'
            },
            'OSAC-A3': {
              key: 'OSAC-A3', title: 'Unassigned feature', priority: 'Major',
              humanReviewStatus: 'awaiting-review', recommendation: 'approve',
              components: [], fixVersions: [], assignee: null
            }
          }
        })
      });
    });

    await skipFirstVisitGuide(page);
    await page.goto('/#/ai-impact/design-review');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    await expect(page.getByText('Alice Core feature')).toBeVisible();
    await expect(page.getByText('Bob UI feature')).toBeVisible();
    await expect(page.getByText('Unassigned feature')).toBeVisible();

    await page.getByRole('button', { name: 'All Assignees' }).click();
    await page.locator('label', { hasText: 'Alice' }).locator('input[type="checkbox"]').check();
    await page.waitForTimeout(500);

    await expect(page.getByText('Alice Core feature')).toBeVisible();
    await expect(page.getByText('Bob UI feature')).not.toBeVisible();
    await expect(page.getByText('Unassigned feature')).not.toBeVisible();

    expect(page.errors).toHaveLength(0);
  });

  test('Design Details: perfect 8/8 score renders green, Size is gone, Component/Fix Version chips show', async ({ page }) => {
    await page.route('**/api/modules/ai-impact/features**', async route => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          lastSyncedAt: '2026-04-19T12:00:00Z',
          totalFeatures: 1,
          features: {
            'OSAC-PERFECT': {
              key: 'OSAC-PERFECT', title: 'Perfect score feature', priority: 'Major',
              humanReviewStatus: 'awaiting-review', recommendation: 'approve',
              components: ['Model Serving'], fixVersions: ['3.5'],
              scores: { feasibility: 2, testability: 2, scope: 2, architecture: 2, total: 8 }
            }
          }
        })
      });
    });
    // FeatureDetailPanel always fetches per-feature detail and test-plan detail
    // on open; without these mocks the real backend 404s (neither exists on
    // disk), logging console errors the assertion below would otherwise flag.
    await page.route('**/api/modules/ai-impact/features/OSAC-PERFECT**', async route => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          latest: {
            key: 'OSAC-PERFECT', title: 'Perfect score feature', priority: 'Major',
            humanReviewStatus: 'awaiting-review', recommendation: 'approve',
            components: ['Model Serving'], fixVersions: ['3.5'],
            scores: { feasibility: 2, testability: 2, scope: 2, architecture: 2, total: 8 }
          },
          history: []
        })
      });
    });
    // A real 404 here is normal app behavior (handled silently), but the browser
    // still logs it to the console; return 200 so the test isn't asserting
    // about an unrelated fetch outcome it doesn't care about.
    await page.route('**/api/modules/ai-impact/test-plans/OSAC-PERFECT**', async route => {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ latest: null, history: [] }) });
    });

    await skipFirstVisitGuide(page);
    await page.goto('/#/ai-impact/design-review');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    await page.getByText('Perfect score feature').click();

    const dialog = page.getByRole('dialog');
    await expect(dialog.getByRole('heading', { name: 'Design Details' })).toBeVisible();
    await expect(dialog.getByText('Size', { exact: true })).toHaveCount(0);
    await expect(dialog.getByText('Model Serving')).toBeVisible();
    await expect(dialog.getByText('3.5')).toBeVisible();
    // Non-exact match also hits Pipeline Progress's "approve — 8/8" detail text,
    // so scope to the score display itself.
    await expect(dialog.getByText('8/8', { exact: true })).toHaveClass(/text-green-600/);

    expect(page.errors).toHaveLength(0);
  });

  test('PRD Details: shows the canonical PRD PR action and Component chip when a canonical PRD PR URL is present', async ({ page }) => {
    await page.route('**/api/modules/ai-impact/features**', async route => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ lastSyncedAt: null, totalFeatures: 0, features: {} })
      });
    });
    await page.route('**/api/modules/ai-impact/rfe-data**', async route => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          fetchedAt: '2026-04-19T12:00:00Z',
          jiraHost: 'https://redhat.atlassian.net',
          metrics: { createdPct: 0, createdChange: 0, trend: 'stable', revisedCount: 0, priorRevisedCount: 0, windowTotal: 1, totalRFEs: 1 },
          trendData: [],
          breakdown: [],
          pipelineFriction: { needsAttentionPct: 0, needsAttentionChange: 0, needsAttentionTrend: 'stable', feasibilityBlockedPct: 0, feasibilityBlockedChange: 0, feasibilityBlockedTrend: 'stable' },
          issues: [
            {
              key: 'EP-42',
              summary: 'PRD with a component and PR',
              status: 'Open',
              priority: 'Major',
              created: '2026-04-01T00:00:00.000Z',
              creatorDisplayName: 'Alice',
              aiInvolvement: 'created',
              components: ['Model Serving'],
              linkedFeature: { key: 'RHAISTRAT-1', fixVersions: [], prdPrUrl: 'https://github.com/osac-project/enhancement-proposals/pull/42' }
            }
          ]
        })
      });
    });
    // A real 404 here is normal app behavior (handled silently), but the browser
    // still logs it to the console; return 200 so the test isn't asserting
    // about an unrelated fetch outcome it doesn't care about.
    await page.route('**/api/modules/ai-impact/test-plans/RHAISTRAT-1**', async route => {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ latest: null, history: [] }) });
    });

    await skipFirstVisitGuide(page);
    await page.goto('/#/ai-impact/prd-review');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    await page.getByText('PRD with a component and PR').click();

    const dialog = page.getByRole('dialog');
    await expect(dialog.getByRole('heading', { name: 'PRD Details' })).toBeVisible();
    await expect(dialog.getByText('Model Serving')).toBeVisible();
    await expect(dialog.getByText('Fix Version', { exact: true })).toHaveCount(0);

    const expectedPrUrl = 'https://github.com/osac-project/enhancement-proposals/pull/42';

    // The top action is the purple "PRD PR" button (distinct styling from the
    // plain inline link Pipeline Progress renders for the same resolved URL).
    const topPrdPrAction = dialog.locator('a.bg-purple-50', { hasText: 'PRD PR' });
    await expect(topPrdPrAction).toBeVisible();
    await expect(topPrdPrAction).toHaveAttribute('href', expectedPrUrl);

    // Pipeline Progress resolves the same PRD PR URL inline, via the same
    // getPrdReviewPrUrl() semantics as the top action — verified independently
    // so the two can't silently disagree.
    const pipelineProgressSection = dialog.getByRole('heading', { name: 'Pipeline Progress' }).locator('xpath=..');
    const pipelineProgressPrdPrLink = pipelineProgressSection.getByRole('link', { name: /PRD PR/ });
    await expect(pipelineProgressPrdPrLink).toBeVisible();
    await expect(pipelineProgressPrdPrLink).toHaveAttribute('href', expectedPrUrl);

    expect(page.errors).toHaveLength(0);
  });

  test('PRD Details: hides the PRD PR action when an EP-prefixed key has no canonical PRD PR URL', async ({ page }) => {
    await page.route('**/api/modules/ai-impact/features**', async route => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ lastSyncedAt: null, totalFeatures: 0, features: {} })
      });
    });
    await page.route('**/api/modules/ai-impact/rfe-data**', async route => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          fetchedAt: '2026-04-19T12:00:00Z',
          jiraHost: 'https://redhat.atlassian.net',
          metrics: { createdPct: 0, createdChange: 0, trend: 'stable', revisedCount: 0, priorRevisedCount: 0, windowTotal: 1, totalRFEs: 1 },
          trendData: [],
          breakdown: [],
          pipelineFriction: { needsAttentionPct: 0, needsAttentionChange: 0, needsAttentionTrend: 'stable', feasibilityBlockedPct: 0, feasibilityBlockedChange: 0, feasibilityBlockedTrend: 'stable' },
          issues: [
            {
              key: 'EP-99',
              summary: 'PRD with an EP key but no PR URL yet',
              status: 'Open',
              priority: 'Major',
              created: '2026-04-01T00:00:00.000Z',
              creatorDisplayName: 'Alice',
              aiInvolvement: 'created',
              components: []
            }
          ]
        })
      });
    });

    await skipFirstVisitGuide(page);
    await page.goto('/#/ai-impact/prd-review');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    await page.getByText('PRD with an EP key but no PR URL yet').click();

    const dialog = page.getByRole('dialog');
    await expect(dialog.getByRole('heading', { name: 'PRD Details' })).toBeVisible();
    await expect(dialog.getByRole('link', { name: /PRD PR/ })).toHaveCount(0);

    expect(page.errors).toHaveLength(0);
  });

  test('Design Review period selector scopes the summary KPIs but not the feature list', async ({ page }) => {
    const now = Date.now();
    const recentCreated = new Date(now - 2 * 24 * 60 * 60 * 1000).toISOString();
    // Outside the default "This Month" (30-day) window but inside "Last 3 Months" (90-day).
    const olderCreated = new Date(now - 45 * 24 * 60 * 60 * 1000).toISOString();

    await page.route('**/api/modules/ai-impact/features**', async route => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          lastSyncedAt: new Date(now).toISOString(),
          totalFeatures: 2,
          features: {
            'OSAC-RECENT': {
              key: 'OSAC-RECENT', title: 'Recently created design feature', priority: 'Major',
              humanReviewStatus: 'awaiting-review', recommendation: 'approve', designStatus: 'reviewed',
              designPrStatus: 'Merged', components: [], fixVersions: [], created: recentCreated
            },
            'OSAC-OLDER': {
              key: 'OSAC-OLDER', title: 'Older design feature outside the month window', priority: 'Major',
              humanReviewStatus: 'awaiting-review', recommendation: 'approve', designStatus: 'reviewed',
              designPrStatus: 'Merged', components: [], fixVersions: [], created: olderCreated
            }
          }
        })
      });
    });

    await page.goto('/#/ai-impact/design-review');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    const totalFeaturesCard = page.locator('div.space-y-1').filter({ hasText: 'Total Designs' });
    const totalFeaturesValue = totalFeaturesCard.locator('span.text-3xl');

    // Default period is "This Month": only the recent feature falls in the window.
    await expect(totalFeaturesValue).toHaveText('1');
    await expect(totalFeaturesCard.getByText('2 all time')).toBeVisible();

    // The feature list is not period-scoped: both features are visible regardless.
    await expect(page.getByText('Recently created design feature')).toBeVisible();
    await expect(page.getByText('Older design feature outside the month window')).toBeVisible();

    // Widening the period pulls the older feature into the KPI population.
    await page.locator('#design-time-window').selectOption('3months');
    await expect(totalFeaturesValue).toHaveText('2');

    // The feature list still shows both, unaffected by the period change.
    await expect(page.getByText('Recently created design feature')).toBeVisible();
    await expect(page.getByText('Older design feature outside the month window')).toBeVisible();

    expect(page.errors).toHaveLength(0);
  });

  test('Test Plan Review renders the live-shaped three-plan workflow', async ({ page }) => {
    await page.route('**/api/modules/ai-impact/test-plans**', async route => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          lastSyncedAt: '2026-09-10T08:00:00Z',
          totalTestPlans: 3,
          testPlans: {
            'TP-3459': { key: 'TP-3459', sourceKey: 'OSAC-3459', feature: 'Ready plan', score: 9, verdict: 'Ready', humanReviewStatus: 'approved', jiraPriority: 'Major', testCaseCount: 15, components: ['API'], reviewedAt: '2026-09-08T08:00:00Z' },
            'TP-3702': { key: 'TP-3702', sourceKey: 'OSAC-3702', feature: 'Six point rework plan', score: 6, verdict: 'Rework', humanReviewStatus: 'awaiting-review', jiraPriority: 'Critical', testCaseCount: 24, components: ['UI'], reviewedAt: '2026-09-09T08:00:00Z' },
            'TP-4291': { key: 'TP-4291', sourceKey: 'OSAC-4291', feature: 'Five point rework plan', score: 5, verdict: 'Rework', testCaseCount: 17, components: [], reviewedAt: '2026-09-10T08:00:00Z' }
          }
        })
      });
    });

    await page.goto('/#/ai-impact/test-plan-review');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    await expect(page.getByRole('heading', { name: 'Test Plan Review', exact: true })).toBeVisible();
    await expect(page.getByText('3 of 3 total')).toBeVisible();
    const sixPointCard = page.locator('.cursor-pointer').filter({ hasText: 'Six point rework plan' });
    await expect(sixPointCard).toContainText('Rework');
    await expect(sixPointCard).toContainText('6/10');

    const reviewFilter = page.locator('select').filter({ has: page.locator('option', { hasText: 'All Review Status' }) });
    await reviewFilter.selectOption('approved');
    await expect(page.getByText('Ready plan')).toBeVisible();
    await expect(page.getByText('Six point rework plan')).not.toBeVisible();
  });

  test('should load Jira AutoFix view', async ({ page }) => {
    await testView(page, 'autofix', 'AutoFix');
  });

  test('autofix bar Jira links use classified issue keys', async ({ page }) => {
    // Demo fixtures are dated April 2026 and fall outside every Autofix time
    // window, so Entered Autofix never renders from live API data. Seed a
    // current-window payload so this test always checks the JQL contract.
    const created = new Date().toISOString();
    await page.route('**/api/modules/ai-impact/autofix-data**', async route => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          fetchedAt: created,
          jiraHost: 'https://redhat.atlassian.net',
          metrics: {
            triageTotal: 3,
            triageVerdicts: {
              ready: 1, missingInfo: 1, notFixable: 0, stale: 1, pending: 0,
              external: 0, securityReview: 0, humanAssigned: 0
            },
            autofixStates: {
              ready: 1, pending: 0, review: 0, ciFailing: 0, merged: 0,
              rejected: 0, maxRetries: 0, blocked: 0, forkUserMissing: 0
            },
            autofixTotal: 1,
            successRate: 0,
            windowTotal: 3,
            totalIssues: 3,
            eligibleCount: 1,
            eligibilityRate: 33,
            staleReminders: 2
          },
          trendData: [],
          issues: [
            {
              key: 'OSAC-READY', summary: 'queued', status: 'New', issueType: 'Bug',
              priority: 'Normal', created, updated: created, components: [],
              assignee: null, labels: ['jira-autofix'], pipelineState: 'autofix-ready'
            },
            {
              key: 'OSAC-STALE', summary: 'stale ticket flagged by triage', status: 'New',
              issueType: 'Bug', priority: 'Normal', created, updated: created,
              components: [], assignee: null, labels: ['jira-triage-stale'],
              pipelineState: 'triage-stale'
            },
            {
              key: 'OSAC-STALE-MISSING', summary: 'stale-flagged ticket awaiting reporter', status: 'New',
              issueType: 'Bug', priority: 'Normal', created, updated: created,
              components: [], assignee: null,
              labels: ['jira-triage-stale', 'jira-triage-missing-info'],
              pipelineState: 'triage-missing-info'
            }
          ]
        })
      });
    });

    await page.goto('/#/ai-impact/autofix');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    const readyRow = page.locator('div.flex.items-center.justify-between').filter({
      has: page.locator('span.text-sm', { hasText: /^Entered Autofix$/ })
    });
    await expect(readyRow).toHaveCount(1);
    const href = await readyRow.locator('a[href*="jql"]').first().getAttribute('href');
    expect(href).toBeTruthy();
    const jql = decodeURIComponent(href);
    expect(jql).toContain('key IN (');
    expect(jql).toContain('OSAC-READY');
    expect(jql).not.toContain('OSAC-STALE');
    expect(jql).not.toContain('assignee is EMPTY');

    // Stale-flagged ticket whose missing-info verdict won: reminder badge visible.
    const missingRow = page.locator('tbody tr').filter({
      has: page.getByRole('link', { name: 'OSAC-STALE-MISSING', exact: true })
    });
    await expect(missingRow).toHaveCount(1);
    await expect(missingRow.locator('span[title="No update for 14+ days"]')).toBeVisible();

    // Stale-only ticket: no reminder badge (state badge already reads Stale).
    const staleRow = page.locator('tbody tr').filter({
      has: page.getByRole('link', { name: 'OSAC-STALE', exact: true })
    });
    await expect(staleRow).toHaveCount(1);
    await expect(staleRow.locator('span[title="No update for 14+ days"]')).toHaveCount(0);

    expect(page.errors).toHaveLength(0);
  });

  test('should load AI Commits view', async ({ page }) => {
    await page.goto('/#/ai-impact/ai-commits');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    const mainContentVisible = await mainContentIsVisible(page);
    expect(mainContentVisible).toBe(true);

    const iframe = page.locator('iframe[title="AI Commits Scanner"]');
    await expect(iframe).toBeVisible();

    expect(page.errors).toHaveLength(0);
  });

  test('AI Commits proxy endpoint responds', async ({ page }) => {
    const response = await page.request.get('/api/modules/ai-impact/ai-commits-proxy?projectId=osac', {
      maxRedirects: 0
    });
    const status = response.status();
    if (status === 200) {
      expect(response.headers()['content-type']).toContain('text/html');
      const body = await response.text();
      expect(body).toContain('AI Commit Scanner');
      expect(body).not.toContain('rh-ecosystem-edge');
    } else {
      expect(status).toBe(302);
    }
  });

  test('should load State of the Union on landing page', async ({ page }) => {
    // SOTU content now lives on the landing page (home), not as an AI Impact nav item
    await page.goto('/');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    const mainContentVisible = await mainContentIsVisible(page);
    expect(mainContentVisible).toBe(true);

    // The SOTU heading should be visible on the landing page
    const sotuHeading = page.locator('text=State of the Union');
    const isVisible = await sotuHeading.isVisible().catch(() => false);
    expect(isVisible).toBe(true);

    expect(page.errors).toHaveLength(0);
  });

  test('should redirect legacy SOTU hash to home', async ({ page }) => {
    await page.goto('/#/ai-impact/state-of-the-union');

    await expect(page).toHaveURL('/#/?projectId=osac');
    await expect(page.getByRole('heading', { name: 'State of the Union', exact: true })).toBeVisible();

    expect(page.errors).toHaveLength(0);
  });
});

/**
 * AI Impact Tools guide modal
 *
 * Verify the "AI Impact Tools" popup describes the OSAC PRD/design/enablement
 * process (OSAC-3117), not the legacy opendatahub RFE workflow.
 */
test.describe('AI Impact Tools guide modal @ai-impact', () => {
  test.beforeEach(async ({ page }) => {
    setupErrorTracking(page);
  });

  test.afterEach(async ({ page }, testInfo) => {
    logCapturedErrors(page, testInfo);
  });

  // Open a view that mounts the guide, then ensure the modal is showing.
  // The guide auto-opens on first visit (empty localStorage); fall back to the
  // floating "AI Impact Guide" button if it is not already visible.
  async function openGuideModal(page) {
    await page.goto('/#/ai-impact/prd-review');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    const heading = page.getByRole('heading', { name: 'AI Impact Tools' });
    if (!(await heading.isVisible().catch(() => false))) {
      await page.locator('button').filter({ hasText: 'AI Impact Guide' }).first().click();
    }
    await expect(heading).toBeVisible();
    // Scope all assertions to the modal so we never match the sidebar nav
    return page.locator('.max-w-2xl').filter({ hasText: 'AI Impact Tools' });
  }

  test('PRD Scoring tab shows OSAC PRD criteria', async ({ page }) => {
    const modal = await openGuideModal(page);
    await modal.getByRole('button', { name: 'PRD Scoring' }).click();

    await expect(modal.getByText('User-Facing Focus')).toBeVisible();
    await expect(modal.getByText('Right-Sized')).toBeVisible();
    await expect(modal.getByText(/7\/10/)).toBeVisible();
    await expect(modal.getByText('/prd-review')).toBeVisible();
    // Legacy opendatahub tooling should be gone
    await expect(modal.getByText('assess-rfe')).toHaveCount(0);

    expect(page.errors).toHaveLength(0);
  });

  test('Design Review tab shows OSAC design criteria', async ({ page }) => {
    const modal = await openGuideModal(page);
    await modal.getByRole('button', { name: 'Design Review' }).click();

    await expect(modal.getByText('Architecture')).toBeVisible();
    await expect(modal.getByText('ep-review').first()).toBeVisible();
    await expect(modal.getByText(/5\/8/).first()).toBeVisible();
    // Legacy strat-creator tooling should be gone
    await expect(modal.getByText('strat.create')).toHaveCount(0);

    expect(page.errors).toHaveLength(0);
  });

  test('Test Plan Review tab shows OSAC scoring criteria', async ({ page }) => {
    const modal = await openGuideModal(page);
    await modal.getByRole('button', { name: 'Test Plan Review' }).click();

    await expect(modal.getByText('Specificity')).toBeVisible();
    await expect(modal.getByText('Scope Fidelity')).toBeVisible();
    await expect(modal.getByText('/decompose').first()).toBeVisible();
    await expect(modal.getByText('test-plan-review').first()).toBeVisible();
    // Legacy opendatahub tooling should be gone
    await expect(modal.getByText('odh-test-gen')).toHaveCount(0);

    expect(page.errors).toHaveLength(0);
  });

  test('Enablement tab shows OSAC Agentic SDLC resources', async ({ page }) => {
    const modal = await openGuideModal(page);
    await modal.getByRole('button', { name: 'Enablement' }).click();

    await expect(modal.getByRole('heading', { name: 'OSAC Agentic SDLC', exact: true })).toBeVisible();
    await expect(modal.getByText('/implement')).toBeVisible();
    await expect(
      modal.getByRole('link', { name: 'Agentic SDLC Presentation' })
    ).toHaveAttribute(
      'href',
      /osac-project\.github\.io\/osac-workspace\/presentations\/ai-assisted-sdlc\.html/
    );

    expect(page.errors).toHaveLength(0);
  });
});
