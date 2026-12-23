import { mkdtemp, rm } from 'node:fs/promises'
import { spawn } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const serverDirectory = fileURLToPath(new URL('../server/', import.meta.url))
const outputDirectory = await mkdtemp(path.join(serverDirectory, '.regression-output-'))
const typeScriptCli = path.join(serverDirectory, 'node_modules', 'typescript', 'bin', 'tsc')

const run = (args) => new Promise((resolve) => {
  const child = spawn(process.execPath, args, {
    cwd: serverDirectory,
    windowsHide: true,
  })
  child.stdout.pipe(process.stdout)
  child.stderr.pipe(process.stderr)
  child.on('error', (error) => {
    process.stderr.write(`${error.message}\n`)
  })
  child.on('close', (code) => resolve(code ?? 1))
})

try {
  const compileResult = await run([
    typeScriptCli,
    '--project',
    path.join(serverDirectory, 'tsconfig.test.json'),
    '--outDir',
    outputDirectory,
  ])
  if (compileResult !== 0) {
    process.exitCode = compileResult
  } else {
    process.exitCode = await run([
      '--test',
      path.join(outputDirectory, 'tests', 'protocol.test.js'),
      path.join(outputDirectory, 'tests', 'server.test.js'),
    ])
  }
} finally {
  await rm(outputDirectory, { recursive: true, force: true })
}
