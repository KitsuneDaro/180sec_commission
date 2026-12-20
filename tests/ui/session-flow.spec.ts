import { expect, test } from '@playwright/test'

test('requester validates the prompt and can cancel the queue', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByText('サーバー接続中').first()).toBeVisible()
  await page.getByRole('button', { name: /依頼する/ }).click()
  await page.getByRole('button', { name: 'この役割で進む' }).click()

  const requestInput = page.getByLabel('依頼文')
  const joinButton = page.getByRole('button', { name: /抽選に参加/ })
  await requestInput.fill('あ'.repeat(101))
  await expect(page.locator('#request-meta')).toContainText('101 / 100')
  await expect(joinButton).toBeDisabled()

  await requestInput.fill('雨上がりの窓辺で眠る白い猫')
  await expect(joinButton).toBeEnabled()
  await joinButton.click()
  await expect(page.getByRole('heading', { name: '抽選を待っています' })).toBeVisible()
  await page.getByRole('button', { name: '待機をキャンセル' }).click()
  await expect(page.getByText('待機をキャンセルしました。')).toBeVisible()
  await expect(requestInput).toBeVisible()
})

test('requester and painter receive the same match with role-specific content', async ({ browser }) => {
  const requesterContext = await browser.newContext()
  const painterContext = await browser.newContext()
  const requesterPage = await requesterContext.newPage()
  const painterPage = await painterContext.newPage()

  try {
    await Promise.all([requesterPage.goto('/'), painterPage.goto('/')])
    await Promise.all([
      expect(requesterPage.getByText('サーバー接続中').first()).toBeVisible(),
      expect(painterPage.getByText('サーバー接続中').first()).toBeVisible(),
    ])

    await requesterPage.getByRole('button', { name: /依頼する/ }).click()
    await requesterPage.getByRole('button', { name: 'この役割で進む' }).click()
    await requesterPage.getByLabel('依頼文').fill('青いマグカップの上の小鳥')

    await painterPage.getByRole('button', { name: /絵を描く/ }).click()
    await painterPage.getByRole('button', { name: 'この役割で進む' }).click()
    await painterPage.getByRole('button', { name: /待機を開始/ }).click()
    await expect(painterPage.getByRole('heading', { name: 'お題を待っています' })).toBeVisible()

    await requesterPage.getByRole('button', { name: /抽選に参加/ }).click()
    await expect(requesterPage.getByText('依頼を届けました')).toBeVisible({ timeout: 8000 })
    await expect(painterPage.getByText('お題が届きました')).toBeVisible({ timeout: 8000 })

    const requesterMatch = await requesterPage.locator('.match-id').innerText()
    const painterMatch = await painterPage.locator('.match-id').innerText()
    expect(requesterMatch).toBe(painterMatch)
    await expect(painterPage.locator('.match-prompt')).toHaveText('青いマグカップの上の小鳥')
    await expect(requesterPage.locator('.match-prompt')).not.toContainText('青いマグカップ')
    await expect(requesterPage.locator('.match-timer-row strong')).toHaveText(/^00:\d{2}$/)
  } finally {
    await Promise.all([requesterContext.close(), painterContext.close()])
  }
})

test('requester flow fits a narrow mobile viewport', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/')
  await page.getByRole('button', { name: /依頼する/ }).click()
  await page.getByRole('button', { name: 'この役割で進む' }).click()

  const requestInput = await page.getByLabel('依頼文').boundingBox()
  expect(requestInput).not.toBeNull()
  expect(requestInput!.x).toBeGreaterThanOrEqual(0)
  expect(requestInput!.x + requestInput!.width).toBeLessThanOrEqual(390)
})