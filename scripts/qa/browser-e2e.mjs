#!/usr/bin/env node
/**
 * Real-browser acceptance for Halo Chat on Halo 2.27.3.
 * Requires Playwright + Chrome at E:\opencodeproject\halo-scratch\browser.
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const WORKSPACE = path.resolve(ROOT, '..')
const BASE = process.env.HALO_BASE_URL || 'http://127.0.0.1:18094'
const ADMIN_USER = process.env.HALO_ADMIN_USER || 'admin'
const ADMIN_PASS = process.env.HALO_ADMIN_PASS || 'Admin@12345'
const PLAYWRIGHT = process.env.PLAYWRIGHT_PATH || 'E:/opencodeproject/halo-scratch/browser/node_modules/playwright'
const VERSION = '2.1.0'
const SHOTS = path.join(ROOT, 'docs', 'screenshots', VERSION)
const RESULT_DIR = path.join(ROOT, 'docs', 'tests')
const PUBLIC = '/apis/api.chat.halo.run/v1alpha1'
const ADMIN = '/apis/console.api.chat.halo.run/v1alpha1'

const { chromium } = require(PLAYWRIGHT)
fs.mkdirSync(SHOTS, { recursive: true })
fs.mkdirSync(RESULT_DIR, { recursive: true })

const results = []
let passed = 0
let failed = 0
const screenshots = []

function check(name, condition, detail = '') {
  const ok = Boolean(condition)
  if (ok) passed++
  else failed++
  results.push({ name, ok, detail: String(detail).slice(0, 600) })
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || !detail ? '' : `  [${detail}]`}`)
}

function basic(value) {
  return 'Basic ' + Buffer.from(value, 'utf8').toString('base64')
}

async function api(method, endpoint, body) {
  const headers = { Authorization: basic(`${ADMIN_USER}:${ADMIN_PASS}`), Accept: 'application/json' }
  if (body !== undefined) headers['Content-Type'] = 'application/json'
  const response = await fetch(BASE + endpoint, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) })
  const text = await response.text()
  let data = null
  try {
    data = text ? JSON.parse(text) : null
  } catch {
    data = text
  }
  return { status: response.status, data, text }
}

function trackErrors(page, tag, errors) {
  page.on('pageerror', (error) => errors.push({ tag, type: 'pageerror', text: error.message }))
  page.on('console', (message) => {
    if (message.type() === 'error') {
      const location = message.location()?.url || ''
      errors.push({ tag, type: 'console', text: `${message.text()}${location ? ` @ ${location}` : ''}` })
    }
  })
  page.on('response', (response) => {
    if (response.status() >= 400) errors.push({ tag, type: 'http', text: `${response.status()} ${response.url()}` })
  })
  page.on('requestfailed', (request) => {
    const failure = request.failure()?.errorText || ''
    if (/ERR_ABORTED|NS_BINDING_ABORTED/i.test(failure)) return
    errors.push({ tag, type: 'requestfailed', text: `${request.method()} ${request.url()} ${failure}` })
  })
}

async function shot(page, name) {
  const target = path.join(SHOTS, name)
  await page.screenshot({ path: target })
  screenshots.push(target)
}

async function loginAdmin(page) {
  await page.goto(`${BASE}/login`, { waitUntil: 'networkidle', timeout: 45000 })
  if (!page.url().includes('/login')) return
  await page.waitForSelector('#username', { timeout: 15000 })
  await page.fill('#username', ADMIN_USER)
  await page.fill('#plainPassword', ADMIN_PASS)
  await Promise.all([
    page.waitForURL((url) => !url.pathname.startsWith('/login'), { timeout: 30000 }),
    page.locator('button[type="submit"]').first().click(),
  ])
  await page.waitForLoadState('networkidle').catch(() => {})
}

async function main() {
  const suffix = String(Date.now()).slice(-6)
  const channelDisplay = `渐进同步体验 ${suffix}`
  const created = await api('POST', `${ADMIN}/channels`, {
    type: 'TOPIC',
    displayName: channelDisplay,
    description: '仅用于真机验收：8 条首屏、7 条增量、滚动与定时补充',
    visibility: 'EVERYONE',
    postPolicy: 'EVERYONE',
    composerMode: 'INHERIT',
    members: [],
  })
  if (created.status !== 201) throw new Error(`Cannot seed channel: ${created.status} ${created.text}`)
  const channelName = created.data.name
  const seededTokenPrefix = `SEQ-${suffix}`
  for (let index = 1; index <= 30; index++) {
    const sent = await api('POST', `${PUBLIC}/channels/${channelName}/messages`, {
      content: `${seededTokenPrefix}-${String(index).padStart(2, '0')} 这是一条用于验证渐进同步与滚动定位的测试消息。`,
    })
    if (sent.status !== 201) throw new Error(`Seed message ${index} failed: ${sent.status} ${sent.text}`)
  }

  // Ensure progressive values for the browser observation.
  const settingsResponse = await api('GET', `${ADMIN}/settings`)
  const tuned = JSON.parse(JSON.stringify(settingsResponse.data.settings))
  tuned.general.initialMessageWindow = 8
  tuned.general.historyBatchSize = 7
  const tunedPut = await api('PUT', `${ADMIN}/settings`, tuned)
  if (tunedPut.status !== 200) throw new Error(`Cannot tune settings: ${tunedPut.status} ${tunedPut.text}`)
  await new Promise((resolve) => setTimeout(resolve, 1000))

  const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--no-sandbox', '--no-proxy-server'] })
  const errors = []
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'zh-CN' })
  const page = await context.newPage()
  trackErrors(page, 'desktop-chat', errors)
  try {
    await loginAdmin(page)
    check('admin logs into Halo Console through real login page', !page.url().includes('/login'), page.url())

    const messageRequests = []
    page.on('request', (request) => {
      const url = new URL(request.url())
      if (request.method() === 'GET' && url.pathname === `${PUBLIC}/channels/${channelName}/messages`) {
        messageRequests.push(url)
      }
    })
    await page.goto(`${BASE}/plugins/halo-chat/?channel=${encodeURIComponent(channelName)}`, { waitUntil: 'domcontentloaded', timeout: 45000 })
    await page.waitForSelector('.hc-root .hc-message', { timeout: 30000 })
    await page.waitForFunction(() => document.querySelectorAll('.hc-message').length >= 8, null, { timeout: 20000 })
    await page.waitForTimeout(350)
    const initialCount = await page.locator('.hc-message').count()
    const firstRequest = messageRequests[0]
    check('browser initial sync requests only the configured 8 newest messages', initialCount === 8 && firstRequest?.searchParams.get('limit') === '8' && !firstRequest?.searchParams.get('cursor'), `count=${initialCount} url=${firstRequest?.toString()}`)
    check('browser initial window is the newest tail of the channel', (await page.locator('.hc-message').first().innerText()).includes(`${seededTokenPrefix}-23`) && (await page.locator('.hc-message').last().innerText()).includes(`${seededTokenPrefix}-30`), `${(await page.locator('.hc-message').first().innerText()).slice(-80)} .. ${(await page.locator('.hc-message').last().innerText()).slice(-80)}`)
    const initialScroll = await page.evaluate(() => {
      const element = document.querySelector('.hc-messages')
      return { top: element.scrollTop, height: element.scrollHeight, client: element.clientHeight, distance: element.scrollHeight - element.scrollTop - element.clientHeight }
    })
    check('entering a channel defaults the message viewport to the very bottom', initialScroll.height > initialScroll.client && initialScroll.distance <= 2, JSON.stringify(initialScroll))

    const design = await page.evaluate(() => {
      const root = document.querySelector('.hc-root')
      const style = getComputedStyle(root)
      return {
        hue: style.getPropertyValue('--hc-hue').trim(),
        primary: style.getPropertyValue('--hc-primary').trim(),
        icons: root.querySelectorAll('svg').length,
        emoji: (root.innerText.match(/\p{Extended_Pictographic}/gu) || []).length,
        overflow: document.documentElement.scrollWidth - window.innerWidth,
        historyButton: document.querySelector('.hc-history__button')?.textContent || '',
      }
    })
    check('Ethereal hue-250 token system is active', design.hue === '250' && design.primary.includes('oklch') && /\.14\b/.test(design.primary), JSON.stringify(design))
    check('new UI uses vector icons only and no emoji glyphs', design.icons >= 15 && design.emoji === 0, `icons=${design.icons} emoji=${design.emoji}`)
    check('desktop layout has no horizontal overflow', design.overflow <= 1, design.overflow)
    check('history affordance explains scroll and idle sync', /滚动/.test(design.historyButton) && /自动/.test(design.historyButton), design.historyButton)
    await shot(page, '01-desktop-chat-initial-window.png')

    // Scroll-to-top triggers the next cursor page while preserving visual position.
    await page.evaluate(() => {
      const element = document.querySelector('.hc-messages')
      element.scrollTop = 0
      element.dispatchEvent(new Event('scroll'))
    })
    await page.waitForFunction(() => document.querySelectorAll('.hc-message').length >= 15, null, { timeout: 10000 })
    const afterScroll = await page.locator('.hc-message').count()
    const scrollState = await page.evaluate(() => {
      const element = document.querySelector('.hc-messages')
      const names = [...document.querySelectorAll('.hc-message__name')].map((node) => node.textContent)
      return { scrollTop: element.scrollTop, scrollHeight: element.scrollHeight, names }
    })
    const cursorRequests = messageRequests.filter((url) => url.searchParams.get('cursor'))
    check('scrolling to top loads one older batch of 7', afterScroll === 15 && cursorRequests.some((url) => url.searchParams.get('limit') === '7'), `count=${afterScroll} cursors=${cursorRequests.length}`)
    check('prepending older messages preserves viewport anchor', scrollState.scrollTop > 0 && scrollState.scrollHeight > 0, JSON.stringify(scrollState))

    // Idle timer slowly fills another batch. It is intentionally a 15 second cadence.
    await page.waitForFunction(() => document.querySelectorAll('.hc-message').length >= 22, null, { timeout: 20000 })
    const afterTimer = await page.locator('.hc-message').count()
    check('idle timer slowly syncs another older batch', afterTimer >= 22, afterTimer)

    // Finish history with a final user scroll.
    for (let attempt = 0; attempt < 2; attempt++) {
      if ((await page.locator('.hc-history__end').count()) > 0) break
      await page.evaluate(() => {
        const element = document.querySelector('.hc-messages')
        element.scrollTop = 0
        element.dispatchEvent(new Event('scroll'))
      })
      await page.waitForTimeout(600)
    }
    await page.waitForFunction(() => document.querySelectorAll('.hc-message').length === 30, null, { timeout: 12000 })
    check('all 30 messages load progressively with one final batch', (await page.locator('.hc-message').count()) === 30 && (await page.locator('.hc-history__end').innerText()).includes('已同步全部消息'))
    const seenTexts = await page.locator('.hc-message__bubble').allInnerTexts()
    check('no duplicated messages across cursor batches', new Set(seenTexts).size === seenTexts.length, `${seenTexts.length} bubbles`)
    check('no message request asks for an unbounded page', messageRequests.every((url) => Number(url.searchParams.get('limit')) <= 50), messageRequests.map((url) => url.search).join(' | '))

    // Send, realtime echo, delete own message through the new confirm dialog.
    const uiToken = `UI-E2E-MSG-${suffix}`
    const composer = page.locator('.hc-composer textarea')
    await composer.fill(uiToken)
    await composer.press('Enter')
    await page.waitForFunction((token) => [...document.querySelectorAll('.hc-message__bubble')].some((node) => node.textContent.includes(token)), uiToken, { timeout: 8000 })
    check('new message sends and appears exactly once', (await page.locator('.hc-message__bubble', { hasText: uiToken }).count()) === 1)
    await page.waitForTimeout(400)
    await page.locator('.hc-message', { hasText: uiToken }).locator('.hc-message__delete').click()
    await page.waitForSelector('.hc-modal [role="dialog"], .hc-modal', { timeout: 5000 })
    check('custom delete confirmation dialog replaces browser confirm', (await page.locator('.hc-modal').innerText()).includes('删除这条消息'))
    await page.locator('.hc-modal__footer button', { hasText: '删除消息' }).click()
    await page.waitForFunction((token) => ![...document.querySelectorAll('.hc-message__bubble')].some((node) => node.textContent.includes(token)), uiToken, { timeout: 8000 })
    check('own message is deleted after confirmation', (await page.locator('.hc-message__bubble', { hasText: uiToken }).count()) === 0)

    // Switch to public and open attachment from a real browser upload.
    await page.locator('.hc-channel-card', { hasText: '公共频道' }).click()
    await page.waitForFunction(() => document.querySelector('.hc-chat-header h1')?.textContent.includes('公共频道'), null, { timeout: 10000 })
    await page.waitForTimeout(600)
    const pngPath = path.join(WORKSPACE, '.dev', 'qa-pixel.png')
    await page.locator('.hc-composer input[type="file"]').setInputFiles(pngPath)
    await page.waitForSelector('.hc-attachment__image', { timeout: 12000 })
    check('uploaded raster image renders inline in the new attachment component', (await page.locator('.hc-attachment__image').count()) >= 1)
    await page.locator('.hc-attachment__image').last().click()
    await page.waitForSelector('.hc-image-preview img', { timeout: 5000 })
    check('image preview opens in an accessible overlay', (await page.locator('.hc-image-preview img').getAttribute('src'))?.includes('/files/'))
    await page.locator('.hc-image-preview__close').click()
    await page.waitForSelector('.hc-image-preview', { state: 'detached', timeout: 5000 })
    await shot(page, '02-desktop-chat-public.png')

    // Extra-large viewport: the initial window fits without a scrollbar, so the
    // page must auto-fill remaining history and still receive brand new messages.
    const largeContext = await browser.newContext({ viewport: { width: 2560, height: 4000 }, locale: 'zh-CN' })
    const large = await largeContext.newPage()
    trackErrors(large, 'oversized-viewport', errors)
    try {
      await large.goto(`${BASE}/plugins/halo-chat/?channel=${encodeURIComponent(channelName)}`, { waitUntil: 'domcontentloaded', timeout: 45000 })
      await large.waitForSelector('.hc-root .hc-message', { timeout: 30000 })
      await large.waitForFunction(() => document.querySelectorAll('.hc-message').length === 30 && document.querySelector('.hc-history__end')?.textContent.includes('已同步全部消息'), null, { timeout: 20000 })
      const largeFilled = await large.evaluate(() => {
        const element = document.querySelector('.hc-messages')
        return {
          count: document.querySelectorAll('.hc-message').length,
          height: element.scrollHeight,
          client: element.clientHeight,
          distance: element.scrollHeight - element.scrollTop - element.clientHeight,
          noScrollbarNeeded: element.scrollHeight <= element.clientHeight + 2,
        }
      })
      check('oversized viewport auto-fills every historical batch when all rows fit without scrolling', largeFilled.count === 30 && largeFilled.noScrollbarNeeded && largeFilled.distance <= 2, JSON.stringify(largeFilled))
      const largeToken = `LARGE-AUTO-NEW-${suffix}`
      const largeSent = await api('POST', `${PUBLIC}/channels/${channelName}/messages`, { content: largeToken })
      if (largeSent.status !== 201) throw new Error(`Large viewport realtime seed failed: ${largeSent.status} ${largeSent.text}`)
      await large.waitForFunction((token) => [...document.querySelectorAll('.hc-message__bubble')].some((node) => node.textContent.includes(token)), largeToken, { timeout: 12000 })
      await large.waitForTimeout(300)
      const largeRealtime = await large.evaluate((token) => {
        const element = document.querySelector('.hc-messages')
        return {
          count: document.querySelectorAll('.hc-message').length,
          hasNew: [...document.querySelectorAll('.hc-message__bubble')].some((node) => node.textContent.includes(token)),
          distance: element.scrollHeight - element.scrollTop - element.clientHeight,
          pending: document.querySelectorAll('.hc-new-messages').length,
        }
      }, largeToken)
      check('a new message on an oversized non-scrollable viewport auto-syncs and stays visible at bottom', largeRealtime.count === 31 && largeRealtime.hasNew && largeRealtime.distance <= 2 && largeRealtime.pending === 0, JSON.stringify(largeRealtime))
    } finally {
      await largeContext.close().catch(() => {})
    }

    // Mobile visitor journey in a fresh browser context.
    const mobileContext = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, locale: 'zh-CN' })
    const mobile = await mobileContext.newPage()
    trackErrors(mobile, 'mobile-chat', errors)
    await mobile.goto(`${BASE}/plugins/halo-chat/`, { waitUntil: 'domcontentloaded', timeout: 45000 })
    await mobile.waitForSelector('.hc-channel-card', { timeout: 25000 })
    const mobileListState = await mobile.evaluate(() => {
      const rail = document.querySelector('.hc-rail')
      const panel = document.querySelector('.hc-panel')
      const root = document.querySelector('.hc-root')
      const rect = rail.getBoundingClientRect()
      return {
        railDisplay: getComputedStyle(rail).display,
        panelDisplay: getComputedStyle(panel).display,
        width: Math.round(rect.width),
        overflow: document.documentElement.scrollWidth - window.innerWidth,
        emoji: (root.innerText.match(/\p{Extended_Pictographic}/gu) || []).length,
      }
    })
    check('mobile channel list fills the viewport without overflow', mobileListState.railDisplay !== 'none' && mobileListState.panelDisplay === 'none' && mobileListState.width === 390 && mobileListState.overflow <= 1, JSON.stringify(mobileListState))
    await shot(mobile, '03-mobile-channel-list.png')
    await mobile.locator('.hc-channel-card', { hasText: '公共频道' }).click()
    await mobile.waitForSelector('.hc-chat-header h1', { timeout: 10000 })
    await mobile.waitForSelector('.hc-composer textarea, .hc-locked button', { timeout: 15000 })
    const mobileChatState = await mobile.evaluate(() => {
      const rail = document.querySelector('.hc-rail')
      const panel = document.querySelector('.hc-panel')
      const root = document.querySelector('.hc-root')
      return {
        railDisplay: getComputedStyle(rail).display,
        panelDisplay: getComputedStyle(panel).display,
        backVisible: getComputedStyle(document.querySelector('.hc-back-btn')).display !== 'none',
        overflow: document.documentElement.scrollWidth - window.innerWidth,
        bubbleWidthsOk: [...document.querySelectorAll('.hc-message__bubble')].every((node) => node.getBoundingClientRect().right <= window.innerWidth + 1 && node.getBoundingClientRect().left >= -1),
        emoji: (root.innerText.match(/\p{Extended_Pictographic}/gu) || []).length,
      }
    })
    check('mobile channel view uses single-pane layout with back control', mobileChatState.railDisplay === 'none' && mobileChatState.panelDisplay !== 'none' && mobileChatState.backVisible && mobileChatState.overflow <= 1 && mobileChatState.bubbleWidthsOk, JSON.stringify(mobileChatState))
    check('mobile chat has vector icons and no emoji glyphs', mobileChatState.emoji === 0)
    if ((await mobile.locator('.hc-locked button').count()) > 0) {
      await mobile.locator('.hc-locked button', { hasText: '设置昵称' }).click()
      await mobile.waitForSelector('.hc-modal', { timeout: 5000 })
      await mobile.waitForTimeout(350)
      const dialogBox = await mobile.locator('.hc-modal').boundingBox()
      check('mobile guest dialog becomes a full-width bottom sheet', Boolean(dialogBox) && dialogBox.width >= 388 && dialogBox.x <= 1 && dialogBox.y + dialogBox.height >= 842, JSON.stringify(dialogBox))
      await shot(mobile, '04-mobile-guest-dialog.png')
      await mobile.locator('.hc-modal input[type="text"]').fill(`访客${suffix}`)
      await mobile.locator('.hc-modal__footer button', { hasText: '开始聊天' }).click()
    }
    await mobile.waitForSelector('.hc-composer textarea', { timeout: 12000 })
    const mobileToken = `MOBILE-REALTIME-${suffix}`
    await mobile.locator('.hc-composer textarea').fill(mobileToken)
    await mobile.locator('.hc-send-btn').click()
    await mobile.waitForFunction((token) => [...document.querySelectorAll('.hc-message__bubble')].some((node) => node.textContent.includes(token)), mobileToken, { timeout: 10000 })
    check('mobile guest sends a message from the new composer', (await mobile.locator('.hc-message.is-own', { hasText: mobileToken }).count()) === 1)
    await mobile.waitForTimeout(500)
    await shot(mobile, '05-mobile-chat-guest.png')
    await page.waitForFunction((token) => [...document.querySelectorAll('.hc-message__bubble')].some((node) => node.textContent.includes(token)), mobileToken, { timeout: 10000 })
    check('desktop admin receives mobile guest message over realtime stream', (await page.locator('.hc-message__bubble', { hasText: mobileToken }).count()) === 1)
    await mobile.locator('.hc-back-btn').click()
    await mobile.waitForFunction(() => getComputedStyle(document.querySelector('.hc-rail')).display !== 'none' && getComputedStyle(document.querySelector('.hc-panel')).display === 'none')
    check('mobile back button returns to the channel list', true)
    await mobileContext.close()

    // Administration console inside Halo 2.27.3.
    await page.goto(`${BASE}/console/chat/admin`, { waitUntil: 'domcontentloaded', timeout: 45000 })
    await page.waitForSelector('.admin-root .admin-stat-card', { timeout: 45000 })
    await page.waitForFunction(() => document.querySelectorAll('.admin-stat-card').length === 4, null, { timeout: 15000 })
    const adminOverview = await page.evaluate(() => {
      const root = document.querySelector('.admin-root')
      return {
        icons: root.querySelectorAll('svg').length,
        emoji: (root.innerText.match(/\p{Extended_Pictographic}/gu) || []).length,
        overflow: document.documentElement.scrollWidth - window.innerWidth,
        tabs: [...document.querySelectorAll('.admin-tabs button')].map((node) => node.textContent.trim()),
      }
    })
    check('admin overview renders four stat cards with all five workspaces', adminOverview.tabs.length === 5 && adminOverview.overflow <= 1, JSON.stringify(adminOverview))
    check('admin interface uses vector icons only', adminOverview.icons >= 20 && adminOverview.emoji === 0, JSON.stringify(adminOverview))
    await shot(page, '06-admin-overview.png')

    await page.locator('.admin-tabs button', { hasText: '频道' }).click()
    await page.waitForSelector('.admin-channel-card', { timeout: 10000 })
    const allChannelCards = await page.locator('.admin-channel-card').count()
    await page.locator('.admin-toolbar__search input').fill('渐进同步体验')
    await page.waitForFunction(() => document.querySelectorAll('.admin-channel-card').length === 1, null, { timeout: 5000 })
    check('admin channel search narrows results immediately', allChannelCards >= 2 && (await page.locator('.admin-channel-card').count()) === 1)
    // Regression for the reported bug: type changes made in the edit dialog
    // must be sent to the API, persisted, and visible on a fresh read.
    await page.locator('.admin-channel-card').first().locator('button', { hasText: '编辑' }).click()
    await page.waitForSelector('.hc-modal', { timeout: 5000 })
    const editSelects = page.locator('.hc-modal select')
    await editSelects.nth(0).selectOption('GROUP')
    await editSelects.nth(1).selectOption('BUILTIN')
    await page.locator('.hc-modal textarea').fill('UI 编辑验证：类型改为群组，输入改为内置')
    await page.locator('.hc-modal__footer button', { hasText: '保存修改' }).click()
    await page.waitForSelector('.hc-modal', { state: 'detached', timeout: 10000 })
    const channelAfterUiEdit = await page.evaluate(async (name) => {
      const response = await fetch('/apis/console.api.chat.halo.run/v1alpha1/channels', { credentials: 'include' })
      const payload = await response.json()
      return payload.items?.find((item) => item.name === name)
    }, channelName)
    check(
      'admin edit dialog persists changed channel type and composer mode',
      channelAfterUiEdit?.type === 'GROUP' &&
        channelAfterUiEdit?.composerMode === 'BUILTIN' &&
        channelAfterUiEdit?.description?.includes('UI 编辑验证'),
      JSON.stringify(channelAfterUiEdit),
    )
    // The protected public channel must show its real fixed type, not "group".
    await page.locator('.admin-toolbar__search input').fill('')
    await page.waitForFunction(() => document.querySelectorAll('.admin-channel-card').length >= 2, null, { timeout: 5000 })
    await page.locator('.admin-channel-card', { hasText: '公共频道' }).locator('button', { hasText: '编辑' }).click()
    await page.waitForSelector('.hc-modal', { timeout: 5000 })
    const publicTypeSelect = page.locator('.hc-modal select').first()
    check(
      'protected public channel edit dialog displays fixed PUBLIC type as disabled',
      (await publicTypeSelect.inputValue()) === 'PUBLIC' && (await publicTypeSelect.isDisabled()),
      `${await publicTypeSelect.inputValue()} disabled=${await publicTypeSelect.isDisabled()}`,
    )
    const publicSelects = page.locator('.hc-modal select')
    check(
      'public channel visibility and posting controls remain editable in the dialog',
      !(await publicSelects.nth(2).isDisabled()) && !(await publicSelects.nth(3).isDisabled()),
      `visibilityDisabled=${await publicSelects.nth(2).isDisabled()} postDisabled=${await publicSelects.nth(3).isDisabled()}`,
    )
    await publicSelects.nth(2).selectOption('AUTHENTICATED')
    await publicSelects.nth(3).selectOption('AUTHENTICATED')
    await page.locator('.hc-modal__footer button', { hasText: '保存修改' }).click()
    await page.waitForSelector('.hc-modal', { state: 'detached', timeout: 10000 })
    const restrictedPublic = await page.evaluate(async () => {
      const response = await fetch('/apis/console.api.chat.halo.run/v1alpha1/channels', { credentials: 'include' })
      const payload = await response.json()
      return payload.items?.find((item) => item.name === 'public')
    })
    check(
      'editing public channel visibility/posting through the dialog persists',
      restrictedPublic?.type === 'PUBLIC' &&
        restrictedPublic?.visibility === 'AUTHENTICATED' &&
        restrictedPublic?.postPolicy === 'AUTHENTICATED',
      JSON.stringify(restrictedPublic),
    )
    // Restore the public channel through the same dialog so later guest journey works.
    await page.locator('.admin-channel-card', { hasText: '公共频道' }).locator('button', { hasText: '编辑' }).click()
    await page.waitForSelector('.hc-modal', { timeout: 5000 })
    const restoreSelects = page.locator('.hc-modal select')
    await restoreSelects.nth(2).selectOption('EVERYONE')
    await restoreSelects.nth(3).selectOption('EVERYONE')
    await page.locator('.hc-modal__footer button', { hasText: '保存修改' }).click()
    await page.waitForSelector('.hc-modal', { state: 'detached', timeout: 5000 })
    const restoredPublic = await page.evaluate(async () => {
      const response = await fetch('/apis/console.api.chat.halo.run/v1alpha1/channels', { credentials: 'include' })
      const payload = await response.json()
      return payload.items?.find((item) => item.name === 'public')
    })
    check(
      'public channel restored to EVERYONE/EVERYONE through the same dialog',
      restoredPublic?.type === 'PUBLIC' &&
        restoredPublic?.visibility === 'EVERYONE' &&
        restoredPublic?.postPolicy === 'EVERYONE',
      JSON.stringify(restoredPublic),
    )
    await page.locator('.admin-toolbar__search input').fill('渐进同步体验')
    await page.waitForFunction(() => document.querySelectorAll('.admin-channel-card').length === 1, null, { timeout: 5000 })
    await shot(page, '07-admin-channels.png')
    await page.locator('.admin-toolbar__search input').fill('')

    await page.locator('.admin-tabs button', { hasText: '聊天记录' }).click()
    await page.waitForSelector('.admin-record-card', { timeout: 15000 })
    await page.locator('.admin-toolbar select').first().selectOption(channelName)
    await page.waitForFunction(() => document.querySelectorAll('.admin-record-card').length === 20, null, { timeout: 10000 })
    check('admin message workspace paginates the selected channel at 20 rows', (await page.locator('.admin-record-card').count()) === 20)
    await page.locator('.admin-toolbar__search input').fill(`${seededTokenPrefix}-30`)
    await page.waitForFunction(() => document.querySelectorAll('.admin-record-card').length === 1, null, { timeout: 10000 })
    check('admin message search locates one record by content keyword', (await page.locator('.admin-record-card').count()) === 1 && (await page.locator('.admin-record-card').innerText()).includes(`${seededTokenPrefix}-30`))
    await shot(page, '08-admin-messages.png')

    await page.locator('.admin-tabs button', { hasText: '文件' }).click()
    await page.waitForSelector('.admin-file-card', { timeout: 15000 })
    check('admin file workspace lists uploaded files with metadata', (await page.locator('.admin-file-card').count()) >= 1 && (await page.locator('.admin-file-card').first().innerText()).includes('上传'))
    await shot(page, '09-admin-files.png')

    await page.locator('.admin-tabs button', { hasText: '设置' }).click()
    await page.waitForSelector('.admin-setting-card', { timeout: 15000 })
    const initialWindowNumber = page.locator('input[type="number"][aria-label="首次同步最新消息条数"]')
    const historyBatchNumber = page.locator('input[type="number"][aria-label="每次补充的历史消息条数"]')
    check('admin settings exposes server-tuned sync values', (await initialWindowNumber.inputValue()) === '8' && (await historyBatchNumber.inputValue()) === '7', `${await initialWindowNumber.inputValue()} / ${await historyBatchNumber.inputValue()}`)
    const messageRateSwitch = page.locator('#admin-message-rate-enabled')
    const messageRateMax = page.locator('#admin-message-rate-max')
    check('message rate limit starts disabled with ALL mode and editable default count after enabling', (await messageRateSwitch.getAttribute('aria-checked')) === 'false' && (await page.locator('#admin-message-rate-mode-all').getAttribute('aria-checked')) === 'true', `enabled=${await messageRateSwitch.getAttribute('aria-checked')}`)
    await messageRateSwitch.click()
    await page.locator('#admin-message-rate-mode-ip').click()
    await messageRateMax.fill('0')
    await page.waitForSelector('.admin-savebar__error', { timeout: 5000 })
    check('message rate limit rejects zero with clear bounds feedback before saving', (await page.locator('.admin-savebar__error').innerText()).includes('1–1000000') && (await page.locator('.admin-savebar .is-primary').isDisabled()), await page.locator('.admin-savebar__error').innerText())
    await messageRateMax.fill('3')
    await initialWindowNumber.fill('4')
    await page.waitForSelector('.admin-savebar__error', { timeout: 5000 })
    check('invalid sync window is blocked before saving with clear feedback', (await page.locator('.admin-savebar__error').innerText()).includes('5–50') && (await page.locator('.admin-savebar .is-primary').isDisabled()))
    await initialWindowNumber.fill('12')
    await historyBatchNumber.fill('18')
    await page.waitForFunction(() => !document.querySelector('.admin-savebar .is-primary')?.disabled, null, { timeout: 5000 })
    await shot(page, '10-admin-settings-dirty.png')
    await page.locator('.admin-savebar .is-primary').click()
    await page.waitForFunction(() => [...document.querySelectorAll('.hc-toast')].some((node) => node.textContent.includes('设置已保存并生效')), null, { timeout: 10000 })
    const tunedMe = await page.evaluate(async () => (await fetch('/apis/api.chat.halo.run/v1alpha1/me')).json())
    check('admin UI save applies new sync window immediately', tunedMe.initialMessageWindow === 12 && tunedMe.historyBatchSize === 18, JSON.stringify({ initial: tunedMe.initialMessageWindow, history: tunedMe.historyBatchSize }))
    const savedRateSettings = await page.evaluate(async () => (await fetch('/apis/console.api.chat.halo.run/v1alpha1/settings', { credentials: 'include' })).json())
    check('admin UI saves enabled IP message limiting and the chosen per-minute count', savedRateSettings?.settings?.messageRateLimit?.enabled === true && savedRateSettings.settings.messageRateLimit.mode === 'IP' && savedRateSettings.settings.messageRateLimit.maxMessages === 3, JSON.stringify(savedRateSettings?.settings?.messageRateLimit))
    await page.reload({ waitUntil: 'domcontentloaded' })
    await page.waitForSelector('.admin-setting-card', { timeout: 30000 })
    check('admin UI settings persist after reload', (await page.locator('input[type="number"][aria-label="首次同步最新消息条数"]').inputValue()) === '12' && (await page.locator('input[type="number"][aria-label="每次补充的历史消息条数"]').inputValue()) === '18' && (await page.locator('#admin-message-rate-enabled').getAttribute('aria-checked')) === 'true' && (await page.locator('#admin-message-rate-mode-ip').getAttribute('aria-checked')) === 'true' && (await page.locator('#admin-message-rate-max').inputValue()) === '3')
    await shot(page, '11-admin-settings-saved.png')
    // Restore documented defaults through the same UI.
    await page.locator('input[type="number"][aria-label="首次同步最新消息条数"]').fill('16')
    await page.locator('input[type="number"][aria-label="每次补充的历史消息条数"]').fill('20')
    await page.locator('#admin-message-rate-max').fill('60')
    await page.locator('#admin-message-rate-mode-all').click()
    await page.locator('#admin-message-rate-enabled').click()
    await page.locator('.admin-savebar .is-primary').click()
    await page.waitForFunction(() => [...document.querySelectorAll('.hc-toast')].some((node) => node.textContent.includes('设置已保存并生效')), null, { timeout: 10000 })
    await page.waitForTimeout(800)
    const restored = await page.evaluate(async () => (await fetch('/apis/api.chat.halo.run/v1alpha1/me')).json())
    check('documented defaults 16 / 20 restored via admin UI', restored.initialMessageWindow === 16 && restored.historyBatchSize === 20, JSON.stringify({ initial: restored.initialMessageWindow, history: restored.historyBatchSize }))
    const restoredRateSettings = await page.evaluate(async () => (await fetch('/apis/console.api.chat.halo.run/v1alpha1/settings', { credentials: 'include' })).json())
    check('message rate limit restored to disabled ALL/60 through the UI', restoredRateSettings?.settings?.messageRateLimit?.enabled === false && restoredRateSettings.settings.messageRateLimit.mode === 'ALL' && restoredRateSettings.settings.messageRateLimit.maxMessages === 60, JSON.stringify(restoredRateSettings?.settings?.messageRateLimit))

    // Mobile administration layout.
    const adminMobile = await context.newPage()
    trackErrors(adminMobile, 'mobile-admin', errors)
    await adminMobile.setViewportSize({ width: 390, height: 844 })
    await adminMobile.goto(`${BASE}/console/chat/admin?tab=overview`, { waitUntil: 'domcontentloaded', timeout: 45000 })
    await adminMobile.waitForSelector('.admin-stat-card', { timeout: 45000 })
    const adminMobileState = await adminMobile.evaluate(() => ({
      overflow: document.documentElement.scrollWidth - window.innerWidth,
      cards: document.querySelectorAll('.admin-stat-card').length,
      tabs: document.querySelectorAll('.admin-tabs button').length,
      width: window.innerWidth,
    }))
    check('admin workspaces remain operable at 390px without page overflow', adminMobileState.overflow <= 1 && adminMobileState.cards === 4 && adminMobileState.tabs === 5, JSON.stringify(adminMobileState))
    await shot(adminMobile, '12-admin-mobile-overview.png')
    await adminMobile.locator('.admin-tabs button', { hasText: '设置' }).click()
    await adminMobile.waitForSelector('.admin-setting-card', { timeout: 15000 })
    const mobileSettingsState = await adminMobile.evaluate(() => ({ overflow: document.documentElement.scrollWidth - window.innerWidth, fields: document.querySelectorAll('.admin-setting-field').length }))
    check('mobile admin settings cards stack and stay within viewport', mobileSettingsState.overflow <= 1 && mobileSettingsState.fields >= 9, JSON.stringify(mobileSettingsState))
    await shot(adminMobile, '13-admin-mobile-settings.png')
    await adminMobile.close()

    const relevantErrors = errors.filter((error) => {
      const text = error.text || ''
      if (/favicon\.ico/.test(text)) return false
      // A console "Failed to load resource" is paired with an explicit HTTP
      // entry above; keep the HTTP URL and discard the duplicate summary.
      if (error.type === 'console' && /Failed to load resource: the server responded with a status of 404/.test(text) && !/@ /.test(text)) return false
      return true
    })
    check('no uncaught page errors or console errors during browser journeys', relevantErrors.length === 0, JSON.stringify(relevantErrors.slice(0, 8)))
  } finally {
    await context.close().catch(() => {})
    await browser.close().catch(() => {})
    await api('DELETE', `${ADMIN}/channels/${channelName}`).catch(() => {})
  }

  const result = { passed, failed, base: BASE, time: new Date().toISOString(), screenshots, results }
  fs.writeFileSync(path.join(RESULT_DIR, `chat-${VERSION}-browser-result.json`), JSON.stringify(result, null, 2), 'utf8')
  console.log(`\n${passed} passed, ${failed} failed`)
  if (failed > 0) process.exitCode = 1
}

main().catch((error) => {
  console.error(error)
  const result = { passed, failed: failed + 1, base: BASE, time: new Date().toISOString(), screenshots, results: [...results, { name: 'uncaught', ok: false, detail: String(error?.stack || error) }] }
  fs.writeFileSync(path.join(RESULT_DIR, `chat-${VERSION}-browser-result.json`), JSON.stringify(result, null, 2), 'utf8')
  process.exitCode = 1
})
