export const toneToGray = (tone: number) => 255 - Math.round((255 * tone) / 8)

export const grayToTone = (gray: number) => {
  if (gray <= 0) return 8
  if (gray >= 255) return 0
  let closest = 1
  let closestDistance = Number.POSITIVE_INFINITY
  for (let tone = 1; tone <= 7; tone += 1) {
    const distance = Math.abs(toneToGray(tone) - gray)
    if (distance < closestDistance) {
      closestDistance = distance
      closest = tone
    }
  }
  return closest
}
