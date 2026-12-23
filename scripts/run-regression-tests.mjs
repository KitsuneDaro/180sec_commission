import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const rootDirectory = fileURLToPath(new URL('../', import.meta.url))
const npmCli = process.env.npm_execpath
const tasks = [
  { name: 'client lint', cwd: 'client', args: ['run', 'lint'] },
  { name: 'client build', cwd: 'client', args: ['run', 'build'] },
  { name: 'server typecheck', cwd: 'server', args: ['run', 'typecheck'] },
  { name: 'server tests', cwd: 'server', args: ['run', 'test:source'] },
  {
    name: 'server/shared/test lint',
    cwd: 'server',
    args: [
      'exec',
      '--',
      'oxlint',
      '--',
      path.join(rootDirectory, 'server', 'src'),
      path.join(rootDirectory, 'shared', 'src'),
      path.join(rootDirectory, 'tests'),
    ],
  },
  { name: 'Playwright UI tests', cwd: 'tests', args: ['run', 'test:e2e'] },
]

const runTask = (task) => new Promise((resolve) => {
  const taskEnvironment = { ...process.env }
  if (task.name === 'Playwright UI tests') {
    taskEnvironment.VITE_BASE_PATH = '/'
  }
  const child = spawn(process.execPath, [npmCli, ...task.args], {
    cwd: path.join(rootDirectory, task.cwd),
    env: taskEnvironment,
    windowsHide: true,
  })
  let output = ''

  child.stdout.setEncoding('utf8')
  child.stderr.setEncoding('utf8')
  child.stdout.on('data', (chunk) => { output += chunk })
  child.stderr.on('data', (chunk) => { output += chunk })
  child.on('error', (error) => {
    output += error.message
  })
  child.on('close', (code, signal) => {
    resolve({ ...task, code, signal, output })
  })
})

const getCountSummary = (result) => {
  if (result.name === 'server tests') {
    const total = result.output.match(/ℹ tests (\d+)/)
    const passed = result.output.match(/ℹ pass (\d+)/)
    if (total && passed) {
      return ` (${passed[1]}/${total[1]} passed)`
    }
  }

  if (result.name === 'Playwright UI tests') {
    const passed = result.output.match(/(\d+) passed(?:\s|$|\()/)
    const failed = result.output.match(/(\d+) failed(?:\s|$|\()/)
    if (passed || failed) {
      return ` (${passed?.[1] ?? '0'} passed, ${failed?.[1] ?? '0'} failed)`
    }
  }

  return ''
}

const getFailureDetails = (result) => {
  const details = result.output
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) =>
      line.startsWith('✖ ') ||
      line.startsWith('not ok ') ||
      /^\d+\)\s/.test(line),
    )
  return [...new Set(details)].slice(0, 5)
}

const results = await Promise.all(tasks.map(runTask))
const failures = results.filter((result) => result.code !== 0)

for (const result of results) {
  const succeeded = result.code === 0
  const label = succeeded ? '成功' : '失敗'
  const suffix = succeeded ? getCountSummary(result) : ''
  console.log(`${label}: ${result.name}${suffix}`)
  if (!succeeded) {
    const details = getFailureDetails(result)
    for (const detail of details) {
      console.log(`  ${detail}`)
    }
    if (details.length === 0) {
      const reason = result.signal ? `signal ${result.signal}` : `exit code ${result.code}`
      console.log(`  ${reason}`)
    }
  }
}

console.log(`結果: ${results.length - failures.length} 成功 / ${failures.length} 失敗`)
process.exitCode = failures.length === 0 ? 0 : 1
