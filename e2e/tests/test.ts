import {
  type Browser,
  type BrowserContext,
  type BrowserContextOptions,
  test as base,
} from '@playwright/test';

/** Every Mapbox host: the API, styles, tiles, fonts and the count of map loads */
const MAPBOX = /^https:\/\/([\w-]+\.)*mapbox\.com\//;

/** Mapterhorn's elevation tiles, which our own styles fetch whether or not Mapbox answers */
const MAPTERHORN = /^https:\/\/tiles\.mapterhorn\.com\//;

/**
 * Stop a context reaching the map's hosts, so that it creates no map load to be billed for and
 * sends nothing to Mapterhorn
 */
export async function blockMap(context: BrowserContext) {
  await context.route(MAPBOX, (route) => route.abort());
  await context.route(MAPTERHORN, (route) => route.abort());
}

/**
 * A context made by hand, as the shared pages need, which `test` cannot block for them. The map's
 * hosts are blocked unless `map` is set.
 */
export async function newContext(
  browser: Browser,
  options?: BrowserContextOptions,
  { map = false } = {},
) {
  const context = await browser.newContext(options);
  if (!map) await blockMap(context);
  return context;
}

/**
 * Playwright's test, with the map's hosts blocked unless a test asks for the map with
 * test.use({ map: true })
 */
export const test = base.extend<{ map: boolean }>({
  map: [false, { option: true }],
  context: async ({ context, map }, use) => {
    if (!map) await blockMap(context);
    await use(context);
  },
});

export { expect } from '@playwright/test';
