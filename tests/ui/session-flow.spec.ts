import { expect, test } from '@playwright/test'

test('all pages disable page scrolling and show footer credits', async ({ page }) => {
  await page.goto('/')

  await expect(page.getByRole('link', { name: 'しらすめし' })).toHaveAttribute(
    'href',
    'https://x.com/uravide0',
  )
  await expect(page.getByRole('link', { name: 'Soybeanman' })).toHaveAttribute(
    'href',
    'https://x.com/Soybeanman504',
  )

  const layout = await page.evaluate(() => ({
    bodyOverflow: getComputedStyle(document.body).overflow,
    rootOverflow: getComputedStyle(document.documentElement).overflow,
    horizontalOverflow: document.documentElement.scrollWidth > document.documentElement.clientWidth,
    verticalOverflow: document.documentElement.scrollHeight > document.documentElement.clientHeight,
  }))
  expect(layout.bodyOverflow).toBe('hidden')
  expect(layout.rootOverflow).not.toBe('scroll')
  expect(layout.horizontalOverflow).toBe(false)
  expect(layout.verticalOverflow).toBe(false)

  const appShellBackground = await page.locator('.app-shell').evaluate((element) =>
    getComputedStyle(element).backgroundImage,
  )
  expect(appShellBackground).not.toContain('linear-gradient')
})

test('requester validates the prompt and can cancel the queue', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByText('サーバー接続中').first()).toBeVisible()
  await page.getByRole('button', { name: /依頼する/ }).click()
  await page.getByRole('button', { name: 'この役割で進む' }).click()

  const requestInput = page.getByLabel('依頼文')
  const joinButton = page.getByRole('button', { name: /抽選に参加/ })
  await requestInput.fill('あ'.repeat(31))
  await expect(page.locator('#request-meta')).toContainText('31 / 30')
  await expect(joinButton).toBeDisabled()

  await requestInput.fill('あなたの好きなキャラクターを描いてください！')
  await expect(joinButton).toBeEnabled()
  await joinButton.click()
  await expect(page.getByRole('heading', { name: '抽選を待っています' })).toBeVisible()
  await expect(page.getByText('次回抽選まで')).toBeVisible()
  await page.getByRole('button', { name: '待機をキャンセル' }).click()
  await expect(page.getByText('待機をキャンセルしました。')).toBeVisible()
  await expect(requestInput).toBeVisible()
})

test('requester can replace the prompt without losing their queue position', async ({ browser }) => {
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
    await requesterPage.getByLabel('依頼文').fill('変更前の依頼')
    await requesterPage.getByRole('button', { name: /抽選に参加/ }).click()
    await expect(requesterPage.getByRole('heading', { name: '抽選を待っています' })).toBeVisible()

    await requesterPage.getByLabel('依頼文').fill('変更後の依頼')
    await requesterPage.getByRole('button', { name: /依頼を再送信/ }).click()
    await expect(requesterPage.getByText('依頼内容を更新しました。抽選待ちは継続しています。')).toBeVisible()
    await requesterPage.setViewportSize({ width: 390, height: 667 })
    const queuedResubmitButton = await requesterPage.getByRole('button', { name: /依頼を再送信/ }).boundingBox()
    const queuedFooter = await requesterPage.locator('.footer-bar').boundingBox()
    expect(queuedResubmitButton).not.toBeNull()
    expect(queuedFooter).not.toBeNull()
    expect(queuedResubmitButton!.y + queuedResubmitButton!.height).toBeLessThanOrEqual(queuedFooter!.y)
    await requesterPage.setViewportSize({ width: 1280, height: 720 })
    await expect(requesterPage.locator('.session-toast')).toHaveCSS('position', 'fixed')
    await expect(requesterPage.locator('.session-toast')).not.toBeVisible({ timeout: 4000 })

    await painterPage.getByRole('button', { name: /絵を描く/ }).click()
    await painterPage.getByRole('button', { name: 'この役割で進む' }).click()
    await painterPage.getByRole('button', { name: /待機を開始/ }).click()
    await expect(painterPage.locator('.drawing-prompt')).toHaveText('変更後の依頼', { timeout: 8000 })
    await expect(painterPage.locator('.drawing-prompt')).not.toHaveText('変更前の依頼')
  } finally {
    await Promise.all([requesterContext.close(), painterContext.close()])
  }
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
    await expect(painterPage.getByRole('heading', { name: '依頼を待っています' })).toBeVisible()

    await requesterPage.getByRole('button', { name: /抽選に参加/ }).click()
    await expect(requesterPage.getByText('依頼を届けました')).toBeVisible({ timeout: 8000 })
    await expect(painterPage.locator('.drawing-prompt')).toHaveText('青いマグカップの上の小鳥', { timeout: 8000 })
    await expect(painterPage.getByText('依頼が届きました')).toHaveCount(0)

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

test('painter can draw, deliver once, and the requester sees the received image', async ({ browser }) => {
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
    await requesterPage.getByLabel('依頼文').fill('一本の線を描いてください')

    await painterPage.getByRole('button', { name: /絵を描く/ }).click()
    await painterPage.getByRole('button', { name: 'この役割で進む' }).click()
    await painterPage.getByRole('button', { name: /待機を開始/ }).click()
    await requesterPage.getByRole('button', { name: /抽選に参加/ }).click()

    const drawingCanvas = painterPage.locator('.drawing-canvas')
    await expect(drawingCanvas).toBeVisible({ timeout: 8000 })
    const deliverButton = painterPage.getByRole('button', { name: '納品' })
    await expect(deliverButton).toBeVisible()
    const visibleLayout = await Promise.all([
      drawingCanvas.boundingBox(),
      deliverButton.boundingBox(),
      painterPage.locator('.drawing-prompt').boundingBox(),
    ])
    const viewport = painterPage.viewportSize()
    expect(viewport).not.toBeNull()
    for (const box of visibleLayout) {
      expect(box).not.toBeNull()
      expect(box!.x).toBeGreaterThanOrEqual(0)
      expect(box!.y).toBeGreaterThanOrEqual(0)
      expect(box!.x + box!.width).toBeLessThanOrEqual(viewport!.width)
      expect(box!.y + box!.height).toBeLessThanOrEqual(viewport!.height)
    }
    const canvasBox = visibleLayout[0]!
    const buttonBox = visibleLayout[1]!
    expect(canvasBox.y).toBeGreaterThanOrEqual(buttonBox.y + buttonBox.height)
    const toolbarButtonBoxes = await Promise.all([
      painterPage.getByRole('button', { name: '描く' }).boundingBox(),
      painterPage.getByRole('button', { name: 'スポイト' }).boundingBox(),
      painterPage.getByRole('button', { name: 'バケツ' }).boundingBox(),
      painterPage.locator('.eraser-toggle').boundingBox(),
      painterPage.getByRole('button', { name: '全消去' }).boundingBox(),
      deliverButton.boundingBox(),
    ])
    for (const box of toolbarButtonBoxes) {
      expect(box).not.toBeNull()
    }
    const toolbarRowY = toolbarButtonBoxes.map((box) => box!.y)
    expect(Math.max(...toolbarRowY) - Math.min(...toolbarRowY)).toBeLessThanOrEqual(2)
    const panelBox = await painterPage.locator('.layer-panel').boundingBox()
    expect(panelBox).not.toBeNull()
    expect(panelBox!.width).toBeLessThan(160)
    expect(canvasBox.width).toBeGreaterThan(panelBox!.width)
    await painterPage.setViewportSize({ width: 390, height: 667 })
    const mobileDrawingBoxes = await Promise.all([
      drawingCanvas.boundingBox(),
      deliverButton.boundingBox(),
      painterPage.locator('.drawing-prompt').boundingBox(),
    ])
    for (const box of mobileDrawingBoxes) {
      expect(box).not.toBeNull()
      expect(box!.x).toBeGreaterThanOrEqual(0)
      expect(box!.y).toBeGreaterThanOrEqual(0)
      expect(box!.x + box!.width).toBeLessThanOrEqual(390)
      expect(box!.y + box!.height).toBeLessThanOrEqual(667)
    }
    expect(mobileDrawingBoxes[0]!.width).toBeGreaterThanOrEqual(200)
    expect(mobileDrawingBoxes[0]!.y)
      .toBeGreaterThanOrEqual(mobileDrawingBoxes[1]!.y + mobileDrawingBoxes[1]!.height)
    await painterPage.setViewportSize({ width: 1280, height: 720 })
    await expect(painterPage.getByRole('button', { name: 'スポイト' })).toBeVisible()
    await expect(painterPage.getByRole('button', { name: 'バケツ' })).toBeVisible()
    await expect(painterPage.locator('.layer-row .layer-name')).toHaveText([
      'layer 5',
      'layer 4',
      'layer 3',
      'layer 2',
      'layer 1',
    ])
    await expect(painterPage.getByText('ペンサイズ')).toBeVisible()
    await painterPage.getByRole('checkbox', { name: '消しゴム' }).check()
    await expect(painterPage.getByRole('checkbox', { name: '消しゴム' })).toBeChecked()
    await expect(painterPage.getByText('消しゴムサイズ')).toBeVisible()
    await expect(painterPage.getByRole('slider', { name: 'トーン濃度' })).toBeVisible()
    await painterPage.getByRole('button', { name: '描く' }).click()
    await expect(painterPage.getByRole('checkbox', { name: '消しゴム' })).not.toBeChecked()
    await expect(painterPage.getByText('ペンサイズ')).toBeVisible()
    await expect(painterPage.locator('.layer-row')).toHaveCount(5)
    const firstLayerVisibility = painterPage.getByRole('button', { name: 'layer 1: 表示' })
    await firstLayerVisibility.click()
    await expect(painterPage.getByRole('button', { name: 'layer 1: 下書き表示' })).toBeVisible()
    await expect(painterPage.getByRole('button', { name: 'バケツ' })).toBeDisabled()
    await painterPage.getByRole('button', { name: 'layer 1: 下書き表示' }).click()
    await expect(painterPage.getByRole('button', { name: 'layer 1: 非表示' })).toBeVisible()
    await expect(painterPage.getByRole('button', { name: 'バケツ' })).toBeDisabled()
    await painterPage.getByRole('button', { name: 'layer 1: 非表示' }).click()
    await expect(painterPage.getByRole('button', { name: 'layer 1: 表示' })).toBeVisible()
    await expect(painterPage.getByText(
      'P2P接続が確立しました。画像は直接送信されます。',
    )).toBeVisible({ timeout: 8000 })
    await drawingCanvas.scrollIntoViewIfNeeded()
    const bounds = await drawingCanvas.boundingBox()
    expect(bounds).not.toBeNull()
    await painterPage.mouse.move(bounds!.x + bounds!.width * 180 / 512, bounds!.y + bounds!.height * 250 / 512)
    await painterPage.mouse.down()
    await painterPage.mouse.move(bounds!.x + bounds!.width * 220 / 512, bounds!.y + bounds!.height * 250 / 512, { steps: 3 })
    await expect.poll(() => drawingCanvas.evaluate((canvas) => {
      const context = canvas.getContext('2d')
      if (!context) return 0
      const { data } = context.getImageData(0, 0, canvas.width, canvas.height)
      let darkPixels = 0
      for (let index = 0; index < data.length; index += 4) {
        if (data[index] === 0) darkPixels += 1
      }
      return darkPixels
    })).toBeGreaterThan(0)
    await painterPage.mouse.move(bounds!.x + bounds!.width * 320 / 512, bounds!.y + bounds!.height * 250 / 512, { steps: 8 })
    await painterPage.mouse.up()

    const drawnPixelCount = await drawingCanvas.evaluate((canvas) => {
      const context = canvas.getContext('2d')
      if (!context) {
        return 0
      }
      const { data } = context.getImageData(0, 0, canvas.width, canvas.height)
      let darkPixels = 0
      for (let index = 0; index < data.length; index += 4) {
        if (data[index] === 0) {
          darkPixels += 1
        }
      }
      return darkPixels
    })
    expect(drawnPixelCount).toBeGreaterThan(0)
    await painterPage.getByRole('checkbox', { name: '消しゴム' }).check()
    await painterPage.mouse.move(bounds!.x + bounds!.width * 180 / 512, bounds!.y + bounds!.height * 250 / 512)
    await painterPage.mouse.down()
    await painterPage.mouse.move(bounds!.x + bounds!.width * 320 / 512, bounds!.y + bounds!.height * 250 / 512, { steps: 8 })
    await painterPage.mouse.up()
    await expect.poll(() => drawingCanvas.evaluate((canvas) => {
      const context = canvas.getContext('2d')
      if (!context) {
        return -1
      }
      const { data } = context.getImageData(0, 0, canvas.width, canvas.height)
      let darkPixels = 0
      for (let index = 0; index < data.length; index += 4) {
        if (data[index] === 0) {
          darkPixels += 1
        }
      }
      return darkPixels
    })).toBe(0)

    await painterPage.getByRole('button', { name: '描く' }).click()
    await painterPage.mouse.move(bounds!.x + bounds!.width * 180 / 512, bounds!.y + bounds!.height * 250 / 512)
    await painterPage.mouse.down()
    await painterPage.mouse.move(bounds!.x + bounds!.width * 320 / 512, bounds!.y + bounds!.height * 250 / 512, { steps: 8 })
    await painterPage.mouse.up()
    painterPage.once('dialog', (dialog) => dialog.accept())
    await painterPage.getByRole('button', { name: '全消去' }).click()
    await expect(painterPage.getByRole('button', { name: 'UNDO' })).toBeEnabled()
    await painterPage.getByRole('button', { name: 'UNDO' }).click()
    await expect(painterPage.getByRole('button', { name: 'REDO' })).toBeEnabled()
    await painterPage.getByRole('button', { name: 'REDO' }).click()
    await expect.poll(() => drawingCanvas.evaluate((canvas) => {
      const context = canvas.getContext('2d')
      if (!context) {
        return -1
      }
      const { data } = context.getImageData(0, 0, canvas.width, canvas.height)
      let darkPixels = 0
      for (let index = 0; index < data.length; index += 4) {
        if (data[index] === 0) {
          darkPixels += 1
        }
      }
      return darkPixels
    })).toBe(0)

    await painterPage.mouse.move(bounds!.x + bounds!.width * 180 / 512, bounds!.y + bounds!.height * 250 / 512)
    await painterPage.mouse.down()
    await painterPage.mouse.move(bounds!.x + bounds!.width * 320 / 512, bounds!.y + bounds!.height * 250 / 512, { steps: 8 })
    await painterPage.mouse.up()

    painterPage.once('dialog', (dialog) => dialog.accept())
    await painterPage.getByRole('button', { name: '納品' }).click()
    await expect(requesterPage.getByRole('heading', { name: '絵が届きました' })).toBeVisible()
    const receivedCanvas = requesterPage.locator('.received-canvas')
    await expect(receivedCanvas).toBeVisible()
    const receivedTitleBox = await requesterPage.getByRole('heading', { name: '絵が届きました' }).boundingBox()
    const receivedCanvasBox = await receivedCanvas.boundingBox()
    expect(receivedTitleBox).not.toBeNull()
    expect(receivedCanvasBox).not.toBeNull()
    expect(receivedTitleBox!.y).toBeLessThan(receivedCanvasBox!.y)
    await expect(requesterPage.locator('.received-drawing')).toHaveClass(/is-celebrating/)
    await expect(requesterPage.locator('.delivery-confetti .confetti-piece')).toHaveCount(28)
    await expect(requesterPage.getByRole('button', { name: '画像を保存' })).toBeVisible()
    await expect(requesterPage.getByRole('button', { name: '画像をコピー' })).toBeVisible()
    const imageDownload = requesterPage.waitForEvent('download')
    await requesterPage.getByRole('button', { name: '画像を保存' }).click()
    expect((await imageDownload).suggestedFilename()).toBe('180sec-commission.png')
    await requesterPage.getByRole('button', { name: '画像をコピー' }).click()
    await expect(requesterPage.locator('.image-action-toast')).not.toBeEmpty()
    const pixelCount = await receivedCanvas.evaluate((canvas) => {
      const context = canvas.getContext('2d')
      if (!context) {
        return { darkPixels: 0, centerPixel: 255 }
      }
      const { data } = context.getImageData(0, 0, canvas.width, canvas.height)
      let darkPixels = 0
      for (let index = 0; index < data.length; index += 4) {
        if (data[index] === 0) {
          darkPixels += 1
        }
      }
      return {
        darkPixels,
        centerPixel: context.getImageData(250, 250, 1, 1).data[0] ?? 255,
      }
    })
    expect(pixelCount.centerPixel).toBe(0)
    expect(pixelCount.darkPixels).toBeGreaterThanOrEqual(drawnPixelCount - 10)
    await expect(painterPage.getByRole('button', { name: /待機を開始/ })).toBeVisible()
    await expect(painterPage.getByRole('heading', { name: '絵を納品しました' })).toBeVisible()
    await expect(painterPage.locator('.received-canvas')).toBeVisible()
    await expect(painterPage.locator('.received-drawing')).toHaveClass(/is-celebrating/)
    await expect(painterPage.locator('.delivery-confetti .confetti-piece')).toHaveCount(28)
    const painterCompletedControls = await Promise.all([
      painterPage.locator('.received-canvas').boundingBox(),
      painterPage.getByRole('button', { name: /待機を開始/ }).boundingBox(),
      painterPage.getByRole('button', { name: '役割選択へ戻る' }).boundingBox(),
    ])
    const painterCompletedViewport = painterPage.viewportSize()
    expect(painterCompletedViewport).not.toBeNull()
    for (const box of painterCompletedControls) {
      expect(box).not.toBeNull()
      expect(box!.x).toBeGreaterThanOrEqual(0)
      expect(box!.y).toBeGreaterThanOrEqual(0)
      expect(box!.x + box!.width).toBeLessThanOrEqual(painterCompletedViewport!.width)
      expect(box!.y + box!.height).toBeLessThanOrEqual(painterCompletedViewport!.height)
    }
    await painterPage.setViewportSize({ width: 390, height: 667 })
    const mobilePainterCompletedControls = await Promise.all([
      painterPage.locator('.received-canvas').boundingBox(),
      painterPage.getByRole('button', { name: /待機を開始/ }).boundingBox(),
      painterPage.getByRole('button', { name: '役割選択へ戻る' }).boundingBox(),
    ])
    for (const box of mobilePainterCompletedControls) {
      expect(box).not.toBeNull()
      expect(box!.x).toBeGreaterThanOrEqual(0)
      expect(box!.y).toBeGreaterThanOrEqual(0)
      expect(box!.x + box!.width).toBeLessThanOrEqual(390)
      expect(box!.y + box!.height).toBeLessThanOrEqual(667)
    }
    await painterPage.setViewportSize({ width: 1280, height: 720 })
    await expect(requesterPage.getByLabel('依頼文')).toBeVisible()
    const requesterControls = await Promise.all([
      receivedCanvas.boundingBox(),
      requesterPage.getByLabel('依頼文').boundingBox(),
      requesterPage.getByRole('button', { name: /抽選に参加/ }).boundingBox(),
      requesterPage.getByRole('button', { name: '役割選択へ戻る' }).boundingBox(),
    ])
    const requesterViewport = requesterPage.viewportSize()
    expect(requesterViewport).not.toBeNull()
    for (const box of requesterControls) {
      expect(box).not.toBeNull()
      expect(box!.x).toBeGreaterThanOrEqual(0)
      expect(box!.y).toBeGreaterThanOrEqual(0)
      expect(box!.x + box!.width).toBeLessThanOrEqual(requesterViewport!.width)
      expect(box!.y + box!.height).toBeLessThanOrEqual(requesterViewport!.height)
    }
    const requesterFooter = await requesterPage.locator('.footer-bar').boundingBox()
    expect(requesterFooter).not.toBeNull()
    for (const box of requesterControls) {
      expect(box!.y + box!.height).toBeLessThanOrEqual(requesterFooter!.y)
    }
    await requesterPage.setViewportSize({ width: 390, height: 667 })
    const mobileRequesterControls = await Promise.all([
      receivedCanvas.boundingBox(),
      requesterPage.getByLabel('依頼文').boundingBox(),
      requesterPage.getByRole('button', { name: /抽選に参加/ }).boundingBox(),
      requesterPage.getByRole('button', { name: '役割選択へ戻る' }).boundingBox(),
    ])
    for (const box of mobileRequesterControls) {
      expect(box).not.toBeNull()
      expect(box!.x).toBeGreaterThanOrEqual(0)
      expect(box!.y).toBeGreaterThanOrEqual(0)
      expect(box!.x + box!.width).toBeLessThanOrEqual(390)
      expect(box!.y + box!.height).toBeLessThanOrEqual(667)
    }
    const mobileRequesterFooter = await requesterPage.locator('.footer-bar').boundingBox()
    expect(mobileRequesterFooter).not.toBeNull()
    for (const box of mobileRequesterControls) {
      expect(box!.y + box!.height).toBeLessThanOrEqual(mobileRequesterFooter!.y)
    }
    await requesterPage.getByRole('button', { name: /抽選に参加/ }).click()
    await expect(requesterPage.getByRole('heading', { name: '抽選を待っています' })).toBeVisible()
    await expect(requesterPage.locator('.received-drawing.is-compact')).toBeVisible()
    await requesterPage.getByRole('button', { name: '待機をキャンセル' }).click()
    await expect(requesterPage.getByRole('heading', { name: '前回の作品' })).toBeVisible()
    await requesterPage.getByRole('button', { name: '役割選択へ戻る' }).click()
    await requesterPage.getByRole('button', { name: /絵を描く/ }).click()
    await requesterPage.getByRole('button', { name: 'この役割で進む' }).click()
    await expect(requesterPage.getByRole('heading', { name: '依頼を待つ' })).toBeVisible()
    await expect(requesterPage.locator('.received-drawing')).toHaveCount(0)
    await painterPage.getByRole('button', { name: '役割選択へ戻る' }).click()
    await painterPage.getByRole('button', { name: /依頼する/ }).click()
    await painterPage.getByRole('button', { name: 'この役割で進む' }).click()
    await expect(painterPage.getByLabel('依頼文')).toBeVisible()
    await expect(painterPage.locator('.received-drawing')).toHaveCount(0)
  } finally {
    await Promise.all([requesterContext.close(), painterContext.close()])
  }
})

test('painter shortcuts change tools and undo or redo strokes', async ({ browser }) => {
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
    await requesterPage.getByLabel('依頼文').fill('ショートカット確認')
    await painterPage.getByRole('button', { name: /絵を描く/ }).click()
    await painterPage.getByRole('button', { name: 'この役割で進む' }).click()
    await painterPage.getByRole('button', { name: /待機を開始/ }).click()
    await requesterPage.getByRole('button', { name: /抽選に参加/ }).click()

    const canvas = painterPage.locator('.drawing-canvas')
    await expect(canvas).toBeVisible({ timeout: 8000 })
    await painterPage.keyboard.press('g')
    await expect(painterPage.getByRole('button', { name: 'バケツ' })).toHaveAttribute('aria-pressed', 'true')
    await painterPage.keyboard.press('f')
    await expect(painterPage.getByRole('button', { name: 'バケツ' })).toHaveAttribute('aria-pressed', 'true')
    await painterPage.keyboard.press('b')
    await expect(painterPage.getByRole('button', { name: '描く' })).toHaveAttribute('aria-pressed', 'true')
    await painterPage.keyboard.press('e')
    await expect(painterPage.getByRole('checkbox', { name: '消しゴム' })).toBeChecked()
    await painterPage.keyboard.press('e')
    await expect(painterPage.getByRole('checkbox', { name: '消しゴム' })).not.toBeChecked()

    const bounds = await canvas.boundingBox()
    expect(bounds).not.toBeNull()
    await painterPage.mouse.move(bounds!.x + bounds!.width * 0.3, bounds!.y + bounds!.height * 0.5)
    await painterPage.mouse.down()
    await painterPage.mouse.move(bounds!.x + bounds!.width * 0.7, bounds!.y + bounds!.height * 0.5, { steps: 8 })
    await painterPage.mouse.up()
    const countDarkPixels = () => canvas.evaluate((element) => {
      const { data } = element.getContext('2d')!.getImageData(0, 0, element.width, element.height)
      let darkPixels = 0
      for (let index = 0; index < data.length; index += 4) {
        if (data[index] === 0) darkPixels += 1
      }
      return darkPixels
    })
    await expect.poll(countDarkPixels).toBeGreaterThan(0)
    await painterPage.keyboard.press('Control+z')
    await expect.poll(countDarkPixels).toBe(0)
    await painterPage.keyboard.press('Control+Shift+z')
    await expect.poll(countDarkPixels).toBeGreaterThan(0)
    await painterPage.keyboard.press('Control+z')
    await painterPage.keyboard.press('Control+y')
    await expect.poll(countDarkPixels).toBeGreaterThan(0)
    await painterPage.mouse.click(
      bounds!.x + bounds!.width * 0.5,
      bounds!.y + bounds!.height * 0.5,
      { button: 'right' },
    )
    await expect(painterPage.getByRole('button', { name: '描く' })).toHaveAttribute('aria-pressed', 'true')
  } finally {
    await Promise.all([requesterContext.close(), painterContext.close()])
  }
})

test('painter automatically delivers the drawing when time runs out', async ({ browser }) => {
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
    await requesterPage.getByLabel('依頼文').fill('時間切れの自動納品テスト')

    await painterPage.getByRole('button', { name: /絵を描く/ }).click()
    await painterPage.getByRole('button', { name: 'この役割で進む' }).click()
    await painterPage.getByRole('button', { name: /待機を開始/ }).click()
    await requesterPage.getByRole('button', { name: /抽選に参加/ }).click()

    await expect(painterPage.locator('.drawing-canvas')).toBeVisible({ timeout: 8000 })
    await expect(requesterPage.getByRole('heading', { name: '絵が届きました' })).toBeVisible({ timeout: 9000 })
    await expect(painterPage.getByRole('button', { name: '納品' })).toHaveCount(0)
  } finally {
    await Promise.all([requesterContext.close(), painterContext.close()])
  }
})

test('painter delivery falls back to the WebSocket relay when WebRTC is unavailable', async ({ browser }) => {
  const requesterContext = await browser.newContext()
  const painterContext = await browser.newContext()
  const disableWebRtc = () => {
    Object.defineProperty(window, 'RTCPeerConnection', {
      configurable: true,
      value: undefined,
    })
  }
  await Promise.all([
    requesterContext.addInitScript(disableWebRtc),
    painterContext.addInitScript(disableWebRtc),
  ])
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
    await requesterPage.getByLabel('依頼文').fill('P2Pが使えない場合の確認')

    await painterPage.getByRole('button', { name: /絵を描く/ }).click()
    await painterPage.getByRole('button', { name: 'この役割で進む' }).click()
    await painterPage.getByRole('button', { name: /待機を開始/ }).click()
    await requesterPage.getByRole('button', { name: /抽選に参加/ }).click()

    await expect(painterPage.getByText('P2P接続を確立できないため、サーバー中継に切り替えました。'))
      .toBeVisible({ timeout: 8000 })
    painterPage.once('dialog', (dialog) => dialog.accept())
    await painterPage.getByRole('button', { name: '納品' }).click()
    await expect(requesterPage.getByRole('heading', { name: '絵が届きました' }))
      .toBeVisible({ timeout: 8000 })
    await expect(requesterPage.locator('.received-canvas')).toBeVisible()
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