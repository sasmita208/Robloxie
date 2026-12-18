import { test as base, expect } from '@playwright/test'

export const test = base.extend({
  page: async ({ page }, runFixture, testInfo) => {
    const diagnostics = { consoleErrors: [], pageErrors: [], failedRequests: [] }

    page.on('console', (message) => {
      if (message.type() === 'error') diagnostics.consoleErrors.push(message.text())
    })
    page.on('pageerror', (error) => diagnostics.pageErrors.push(error.stack || error.message))
    page.on('requestfailed', (request) => diagnostics.failedRequests.push({
      url: request.url(),
      method: request.method(),
      error: request.failure()?.errorText || 'Unknown network failure',
    }))

    // Every test gets its own browser context. This clears only that isolated
    // context's app storage once and preserves it through page reloads.
    await page.addInitScript(() => {
      if (location.protocol !== 'http:' && location.protocol !== 'https:') return
      if (sessionStorage.getItem('__robloxie_qa_context_initialized__')) return
      localStorage.clear()
      sessionStorage.setItem('__robloxie_qa_context_initialized__', 'yes')
    })

    await runFixture(page)

    await testInfo.attach('browser-diagnostics', {
      body: Buffer.from(JSON.stringify(diagnostics, null, 2)),
      contentType: 'application/json',
    })

    if (testInfo.status !== testInfo.expectedStatus && !page.isClosed()) {
      const screenshotPath = testInfo.outputPath('failure.png')
      try {
        await page.screenshot({ path: screenshotPath, fullPage: true })
        await testInfo.attach('failure-screenshot', { path: screenshotPath, contentType: 'image/png' })
      } catch (error) {
        diagnostics.screenshotError = error.message
      }
    }
  },
})

export { expect }
