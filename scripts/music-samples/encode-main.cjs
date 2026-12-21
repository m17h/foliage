// Electron main process of build.mjs: encodes the jobs of argv[2] (JSON) in a hidden window.
const { app, BrowserWindow } = require('electron')
const fs = require('node:fs')

const job = JSON.parse(fs.readFileSync(process.argv.at(-1), 'utf8'))
app.disableHardwareAcceleration()
void app.whenReady().then(async () => {
  const window = new BrowserWindow({ show: false, webPreferences: { nodeIntegration: true, contextIsolation: false, sandbox: false } })
  let code = 0
  try {
    await window.loadFile(job.page)
    for (const f of job.files) {
      const size = await window.webContents.executeJavaScript(`Encode.encodeFile(${JSON.stringify(f.from)}, ${JSON.stringify(f.to)}, ${!!f.mono}, ${f.bitrate})`)
      console.log(`${f.name}: ${Math.round(size / 1000)} kB`)
    }
  } catch (error) {
    console.error(error)
    code = 1
  }
  app.exit(code)
})
