import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

const A11Y_CONTRACT_RULES = [
  'nested-interactive',
  'aria-allowed-attr',
  'aria-required-children',
  'aria-prohibited-attr',
];

const BLOCKING_IMPACTS = new Set(['critical', 'serious']);

async function assertNoBlockingAriaOrNestingViolations(page: Page) {
  const results = await new AxeBuilder({ page })
    .withRules(A11Y_CONTRACT_RULES)
    .analyze();

  const blocking = results.violations.filter(
    (violation) => violation.impact && BLOCKING_IMPACTS.has(violation.impact),
  );

  expect(blocking, JSON.stringify(blocking, null, 2)).toEqual([]);
}

test.describe('Accessibility contract smoke suite', () => {
  test('Today tasks view passes ARIA and nesting checks and preserves row + checkbox workflows', async ({ page }) => {
    await page.goto('/#/tasks');
    await page.locator('.interactive-row-surface').first().waitFor({ state: 'visible' });

    await assertNoBlockingAriaOrNestingViolations(page);

    const firstRow = page.locator('.interactive-row-surface').first();
    const checkbox = firstRow.locator('.interactive-row-action button').first();
    const primaryButton = firstRow.locator('button.interactive-row-primary').first();

    // Clicking the primary button opens the task detail pane without nested-interactive elements.
    await primaryButton.click();
    await expect(page.locator('.task-workspace-docked, [role="dialog"]')).toBeVisible();

    // Clicking the sibling completion checkbox toggles completion without nesting issues.
    const checkboxLabel = await checkbox.getAttribute('aria-label');
    expect(checkboxLabel).toBeTruthy();
    await checkbox.click();
    await expect(page.locator('[role="status"]')).toBeVisible();
    await expect(page.getByRole('button', { name: checkboxLabel! })).toHaveCount(0);
  });

  test('Calendar view passes ARIA and nesting checks and preserves card + completion toggle workflows', async ({ page }) => {
    await page.goto('/#/calendar');
    const firstCard = page.locator('[data-task-id].calendar-event-card').first();
    await firstCard.waitFor({ state: 'visible' });

    await assertNoBlockingAriaOrNestingViolations(page);

    const toggle = firstCard.locator('[data-complete-toggle]');
    const beforePressed = await toggle.getAttribute('aria-pressed');
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-pressed', beforePressed === 'true' ? 'false' : 'true');

    // Clicking the card primary button opens the task detail dialog.
    await firstCard.locator('button.interactive-row-primary').click();
    await expect(page.locator('[role="dialog"]')).toBeVisible();
  });
});
