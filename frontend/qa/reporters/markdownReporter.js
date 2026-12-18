import fs from 'node:fs'
import path from 'node:path'

const featureFiles = {
  'auth.spec.js': ['Authentication', 'src/pages/Auth.jsx, src/services/auth.js'],
  'dashboard.spec.js': ['Dashboard', 'src/pages/Dashboard.jsx, src/services/exchanges.js'],
  'exchange.spec.js': ['Exchange', 'src/pages/ExchangeOverview.jsx, src/pages/ExchangeForms.jsx, src/services/exchanges.js'],
  'restrictions.spec.js': ['Restrictions', 'src/components/RestrictionSection.jsx, src/services/restrictions.js, src/services/exchanges.js'],
  'assignments.spec.js': ['Private assignments', 'src/components/AssignmentReveal.jsx, src/services/exchanges.js'],
  'redraw.spec.js': ['General redraw', 'src/pages/ExchangeOverview.jsx, src/services/exchanges.js, src/services/notifications.js'],
  'redraw-requests.spec.js': ['Private redraw requests', 'src/components/RedrawRequests.jsx, src/services/redrawRequests.js, src/services/notifications.js'],
  'recovery.spec.js': ['Dropout recovery', 'src/components/RecoveryDrawReview.jsx, src/services/exchanges.js, src/services/notifications.js'],
  'draw-history.spec.js': ['Draw history', 'src/components/DrawHistory.jsx, src/utils/drawHistory.js, src/services/exchanges.js'],
  'wishlist.spec.js': ['Wishlist', 'src/components/WishlistSection.jsx, src/components/WishlistItemForm.jsx, src/services/wishlists.js'],
  'privacy.spec.js': ['Privacy', 'src/context/AuthContext.jsx, src/services/auth.js, src/services/exchanges.js, src/services/wishlists.js'],
  'visual.spec.js': ['Visual layout', 'src/App.css, src/components/InvitePanel.jsx'],
}

function featureFor(test) {
  return featureFiles[path.basename(test.file || test.location?.file || '')] || ['Frontend', 'Investigate the test location and related page/service']
}

function markdownPath(filePath) {
  return filePath ? path.relative(process.cwd(), filePath).split(path.sep).join('/') : ''
}

function reportLinkPath(filePath) {
  return filePath ? path.relative(path.resolve(process.cwd(), 'test-results'), path.resolve(process.cwd(), filePath)).split(path.sep).join('/') : ''
}

function readDiagnostics(result) {
  const attachment = result.attachments.find((item) => item.name === 'browser-diagnostics')
  if (!attachment || !attachment.body) return null
  try {
    return JSON.parse(attachment.body.toString())
  } catch {
    return null
  }
}

function failureSummary(record) {
  if (path.basename(record.file) === 'visual.spec.js' && record.title.includes('mobile-390x844')) {
    return {
      description: 'The exchange invitation actions are stretched to 145px tall on the 390×844 mobile viewport.',
      expected: 'Invitation controls should remain compact and measure no more than the 96px responsive control-height threshold.',
    }
  }
  return {
    description: 'The automated browser assertion failed for ' + record.title + '.',
    expected: 'The behavior and assertion described by the test should pass.',
  }
}

export default class MarkdownQAReporter {
  constructor() {
    this.records = []
    this.startedAt = new Date()
  }

  onTestEnd(test, result) {
    const attachments = result.attachments.map((attachment) => ({
      name: attachment.name,
      path: markdownPath(attachment.path),
      contentType: attachment.contentType,
    }))
    this.records.push({
      title: test.titlePath().filter(Boolean).join(' › '),
      location: markdownPath(test.location.file) + ':' + test.location.line,
      file: test.location.file,
      status: result.status,
      duration: result.duration,
      errors: result.errors.map((error) => error.message || String(error)),
      attachments,
      diagnostics: readDiagnostics(result),
    })
  }

  onEnd(result) {
    const outputDir = path.resolve(process.cwd(), 'test-results')
    fs.mkdirSync(outputDir, { recursive: true })
    const failures = this.records.filter((record) => ['failed', 'timedOut', 'interrupted'].includes(record.status))
    const blocked = this.records.filter((record) => ['skipped', 'expected', 'flaky'].includes(record.status))
    const pass = this.records.filter((record) => record.status === 'passed')
    const diagnosticIssues = this.records.filter((record) => {
      const diagnostic = record.diagnostics
      return record.status === 'passed' && diagnostic && (
        diagnostic.consoleErrors.length || diagnostic.pageErrors.length || diagnostic.failedRequests.length
      )
    })
    let bugIndex = 0
    const bugId = () => 'RBX-QA-' + String(++bugIndex).padStart(4, '0')
    const lines = [
      '# Robloxie Frontend QA Report',
      '',
      '- Run started: ' + this.startedAt.toISOString(),
      '- Report generated: ' + new Date().toISOString(),
      '- Browser: Chromium (Playwright)',
      '- Result: **' + result.status + '**',
      '- Passed: ' + pass.length + ' · Failed: ' + failures.length + ' · Blocked/skipped: ' + blocked.length,
      '',
      '> Test data uses randomized .test email addresses in isolated Playwright browser contexts. The configured target is local Vite only.',
      '',
      '## Confirmed test failures',
      '',
    ]

    if (!failures.length) lines.push('None in this run.')
    for (const record of failures) {
      const info = featureFor(record)
      const summary = failureSummary(record)
      const screenshot = record.attachments.find((attachment) => attachment.name === 'failure-screenshot')
      lines.push(
        '### ' + bugId() + ' · ' + info[0] + ' · Severity: Medium (triage default)',
        '',
        '- Affected page/feature: ' + info[0],
        '- Description: ' + summary.description,
        '- Test: ' + record.title,
        '- Location: ' + record.location,
        '- Reproduction: Run npx playwright test ' + markdownPath(record.file) + ' --project=chromium.',
        '- Expected: ' + summary.expected,
        '- Actual: ' + (record.errors.join('\n\n') || 'The test ended with status ' + record.status + '.'),
        '- Screenshot: ' + (screenshot && screenshot.path ? '[' + 'failure screenshot](' + reportLinkPath(screenshot.path) + ')' : 'Not available.'),
        '- Suggested investigation: ' + info[1] + '.',
        '',
      )
      if (record.diagnostics) {
        lines.push('Browser diagnostics:')
        lines.push('- Console errors: ' + (record.diagnostics.consoleErrors.join(' | ') || 'None'))
        lines.push('- Uncaught page errors: ' + (record.diagnostics.pageErrors.join(' | ') || 'None'))
        lines.push('- Failed requests: ' + (record.diagnostics.failedRequests.map((item) => item.method + ' ' + item.url + ': ' + item.error).join(' | ') || 'None'))
        lines.push('')
      }
    }

    lines.push('## Potential browser/runtime issues', '')
    if (!diagnosticIssues.length) lines.push('No console errors, uncaught page errors, or failed requests were captured in passing tests.')
    for (const record of diagnosticIssues) {
      const info = featureFor(record)
      lines.push('### ' + bugId() + ' · ' + info[0] + ' · Severity: Low (triage default)', '', '- Test/page: ' + record.title, '- Location: ' + record.location)
      lines.push('- Console errors:', ...(record.diagnostics.consoleErrors.length ? record.diagnostics.consoleErrors.map((item) => '  - ' + item) : ['  - None']))
      lines.push('- Uncaught page errors:', ...(record.diagnostics.pageErrors.length ? record.diagnostics.pageErrors.map((item) => '  - ' + item) : ['  - None']))
      lines.push('- Failed requests:', ...(record.diagnostics.failedRequests.length ? record.diagnostics.failedRequests.map((item) => '  - ' + item.method + ' ' + item.url + ': ' + item.error) : ['  - None']))
      lines.push('- Suggested investigation: ' + info[1] + '.', '')
    }

    lines.push('## Blocked or skipped tests', '')
    if (!blocked.length) lines.push('None.')
    for (const record of blocked) lines.push('- **' + record.status + '** · ' + record.title + ' (' + record.location + ')')

    lines.push('', '## Passed tests', '')
    if (!pass.length) lines.push('None.')
    for (const record of pass) {
      const screenshots = record.attachments.filter((attachment) => attachment.contentType === 'image/png')
      const links = screenshots.map((item) => '[' + item.name + '](' + reportLinkPath(item.path) + ')').join(', ')
      lines.push('- ' + record.title + (links ? ' — ' + links : ''))
    }

    lines.push('', '## Coverage not yet implemented', '')
    lines.push(
      '- Profile photo upload validation and avatar selection flows.',
      '- Ownership transfer and disband confirmation end-to-end flows.',
      '- Assignment secrecy and restriction management; these are not currently exposed as complete participant-facing workflows.',
      '- Cross-browser coverage beyond Chromium.',
      '- Long-running, repeated-run or accessibility audit coverage.',
      '',
      'A missing test is not evidence that a feature works. Severity labels are triage defaults and require human review.',
    )

    fs.writeFileSync(path.join(outputDir, 'qa-report.md'), lines.join('\n') + '\n')
  }
}
