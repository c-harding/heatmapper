import { type BrowserContext, type Page } from '@playwright/test';

import { CONTEXT_OPTIONS } from './data';
import { activityCount, expectAllActivities, loadButton, logIn } from './helpers';
import { expect, newContext, test } from './test';

const rows = (page: Page) => page.locator('.sidebar-item-list > *');
const groups = (page: Page) => page.locator('[role="group"][aria-labelledby]');
const scroller = (page: Page) => page.locator('[data-sidebar-scroller]');

async function openTab(page: Page, name: string) {
  const tab = page.locator(`section[aria-label="${name}"]`);
  const header = tab.locator('button[aria-expanded]');
  if ((await header.getAttribute('aria-expanded')) !== 'true') await header.click();
  return tab;
}

const groupBy = (page: Page) =>
  page
    .locator('label')
    .filter({ has: page.locator('xpath=./span[normalize-space()="Group by"]') })
    .locator('select');

const sportFilter = (page: Page) =>
  page
    .locator('label')
    .filter({ has: page.locator('xpath=./span[normalize-space()="Sport type"]') })
    .locator('select');

test.describe('sidebar list', () => {
  test.describe.configure({ mode: 'serial' });

  let context: BrowserContext;
  let page: Page;

  test.beforeAll(async ({ browser }) => {
    context = await newContext(browser, CONTEXT_OPTIONS);
    page = await context.newPage();
    await page.goto('/');
    await loadButton(page).click();
    await logIn(page);
    await expectAllActivities(page);
  });

  test.afterAll(async () => {
    await context.close();
  });

  test('skips off-screen rows with content-visibility while measuring average height', async () => {
    const count = activityCount();
    await expect(rows(page)).toHaveCount(count);

    const metrics = await page.evaluate(() => {
      const items = document.querySelectorAll<HTMLElement>('.sidebar-item-list > *');
      const container = document.querySelector<HTMLElement>('.sidebar-item-list')?.parentElement;
      const firstChild = items[0]?.firstElementChild;
      const lastChild = items[items.length - 1]?.firstElementChild;
      return {
        avgHeight: parseFloat(
          container ? getComputedStyle(container).getPropertyValue('--avg-item-height') : '0',
        ),
        firstLaidOut: firstChild?.checkVisibility({ contentVisibilityAuto: true }) ?? false,
        lastLaidOut: lastChild?.checkVisibility({ contentVisibilityAuto: true }) ?? true,
      };
    });

    expect(metrics.firstLaidOut).toBe(true);
    expect(metrics.lastLaidOut).toBe(false);
    expect(metrics.avgHeight).toBeGreaterThanOrEqual(36);
    expect(metrics.avgHeight).toBeLessThanOrEqual(55);
  });

  test('supports single, ctrl, shift-range and multi-select mode clicks', async () => {
    const selected = page.locator('.sidebar-item-selected');

    await rows(page).nth(0).click();
    await expect(selected).toHaveCount(1);
    await expect(rows(page).nth(0)).toHaveClass(/sidebar-item-selected/);

    // Plain click replaces the previous selection
    await rows(page).nth(2).click();
    await expect(selected).toHaveCount(1);
    await expect(rows(page).nth(0)).not.toHaveClass(/sidebar-item-selected/);
    await expect(rows(page).nth(2)).toHaveClass(/sidebar-item-selected/);

    // Ctrl+click toggles an additional row
    await rows(page)
      .nth(4)
      .click({ modifiers: ['Control'] });
    await expect(selected).toHaveCount(2);

    // Shift+click selects a contiguous range from the base row
    await rows(page).nth(1).click();
    await rows(page)
      .nth(4)
      .click({ modifiers: ['Shift'] });
    await expect(selected).toHaveCount(4);

    // Multi-selection mode shows row checkboxes reflecting selection state
    const selectionTab = await openTab(page, 'Selection');
    const mode = selectionTab.getByRole('checkbox', { name: 'Multiple selection mode' });
    await mode.check();
    await expect(rows(page).nth(1).getByRole('img', { name: 'Selected' })).toBeVisible();
    await expect(rows(page).nth(0).getByRole('img', { name: 'Not selected' })).toBeVisible();

    await selectionTab.getByRole('button', { name: 'Clear', exact: true }).click();
    await expect(selected).toHaveCount(0);
    await mode.uncheck();
  });

  test('scrollToSelected lands accurately on a far-off skipped row', async () => {
    const targetIndex = activityCount() - 20;

    const inView = await page.evaluate(async (index) => {
      const list = document.querySelectorAll<HTMLElement>('.sidebar-item-list > *');
      const target = list[index];
      const box = document.querySelector<HTMLElement>('[data-sidebar-scroller]')!;

      // Select the far row, then return to the top so it is skipped by content-visibility
      target.scrollIntoView({ behavior: 'instant', block: 'center' });
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      target.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      box.scrollTop = 0;
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));

      // Clicking the header logo at the top triggers `scrollDown` -> `scrollToSelected()`
      document.querySelector('svg')!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      await new Promise((r) =>
        requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(r))),
      );

      const scrollerRect = box.getBoundingClientRect();
      const targetRect = target.getBoundingClientRect();
      return (
        targetRect.height > 0 &&
        targetRect.top >= scrollerRect.top &&
        targetRect.bottom <= scrollerRect.bottom + 2
      );
    }, targetIndex);

    expect(inView).toBe(true);
    await scroller(page).evaluate((el) => {
      el.scrollTop = 0;
    });
  });

  test('grouped view preserves sticky headers, collapse scroll, and shrinks filtered groups', async () => {
    await openTab(page, 'Grouping');
    await groupBy(page).selectOption({ label: 'Month' });
    await expect(groups(page).first()).toBeVisible();

    await page.getByRole('button', { name: 'Expand all' }).click();
    await expect(rows(page).first()).toBeVisible();

    // Measure an off-screen group's estimated height before and after filtering
    const heightBeforeFilter = await groups(page)
      .last()
      .evaluate((el) => el.getBoundingClientRect().height);

    await openTab(page, 'Filter');
    await sportFilter(page).selectOption({ label: 'Biking' });
    await expect
      .poll(() =>
        groups(page)
          .last()
          .evaluate((el) => el.getBoundingClientRect().height),
      )
      .toBeLessThan(heightBeforeFilter);

    await sportFilter(page).selectOption({ label: 'All sports' });

    // Switch to Year so a single group is tall enough to scroll past and test sticky + fold
    await openTab(page, 'Grouping');
    await groupBy(page).selectOption({ label: 'Year' });
    await expect(groups(page).first()).toBeVisible();

    // Wait for the CSS grid-template-rows expand transition to settle
    await page.waitForTimeout(600);

    const stickyResult = await page.evaluate(async () => {
      const box = document.querySelector<HTMLElement>('[data-sidebar-scroller]')!;
      const group = document.querySelector<HTMLElement>('[role="group"][aria-labelledby]')!;
      const header = group.firstElementChild as HTMLElement;

      box.scrollTop = 1200;
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));

      const scrollerTop = box.getBoundingClientRect().top;
      const groupTopScrolled = group.getBoundingClientRect().top;
      const headerTopScrolled = header.getBoundingClientRect().top;
      const stickyWorked =
        groupTopScrolled < scrollerTop &&
        headerTopScrolled >= scrollerTop &&
        headerTopScrolled < scrollerTop + 120;

      // Collapsing while scrolled past the top of the group should bring the header back into view
      const scrollTopBeforeCollapse = box.scrollTop;
      group.querySelector<HTMLButtonElement>('button[aria-expanded="true"]')!.click();
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      const scrollTopAfterCollapse = box.scrollTop;

      return { stickyWorked, scrolledBackUp: scrollTopAfterCollapse < scrollTopBeforeCollapse };
    });

    expect(stickyResult.stickyWorked).toBe(true);
    expect(stickyResult.scrolledBackUp).toBe(true);

    // Clean up grouping back to None
    await groupBy(page).selectOption({ label: 'None' });
  });
});
