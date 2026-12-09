// Hammerspoon 2 config (JavaScript). Linked to ~/.config/Hammerspoon2/init.js by `make install`.
//
// Docking workflow:
//   1. Plug in / unplug a display -> after it settles, the layout saved for that display
//      combination is re-applied (position, size, and desktop/Space of each window).
//   2. Chrome windows stuck in native full screen leave it (macOS returns them to the desktop they
//      came from) and are placed on the right half of the external display.
//
// Hotkeys:  ctrl+alt+S  save current layout for the connected displays
//           ctrl+alt+L  re-apply the saved layout now (incl. the Chrome step)
//           ctrl+alt+C  only the Chrome step
//
// Layouts live in layouts.json next to this file (machine-local, not in the dotfiles repo).
// Needs Accessibility permission for Hammerspoon 2. Spaces handling uses private macOS APIs.

const CONFIG = {
  layoutFile: hs.appinfo.configDir + "/layouts.json",
  chromeBundleID: "com.google.Chrome",
  settleSeconds: 3, // wait after a display change before acting (macOS fires several events)
  fullscreenExitSeconds: 1.2, // let the Space animation finish before moving the window
}

hs.window.animationDuration = 0

// ---- helpers --------------------------------------------------------------------------------

const notify = (msg) => { console.log(msg); hs.ui.alert(msg).duration(2).show() }

// A "profile" is the set of connected displays; each profile has its own saved layout.
const profileKey = () => hs.screen.all().map((s) => s.uuid).sort().join("+")
const screenByUUID = (uuid) => hs.screen.all().find((s) => s.uuid === uuid)
const externalScreen = () =>
  hs.screen.all().find((s) => !/built-?in/i.test(s.name)) || hs.screen.primary()

function loadLayouts() {
  if (!hs.fs.exists(CONFIG.layoutFile)) return {}
  try { return JSON.parse(hs.fs.read(CONFIG.layoutFile)) } catch (e) { console.error("layouts.json: " + e.message); return {} }
}
const saveLayouts = (all) => hs.fs.write(CONFIG.layoutFile, JSON.stringify(all, null, 2), false)

const standardWindows = () => hs.window.allWindows().filter((w) => w.isStandard && !w.isMinimized)

const rightHalf = (screen) => {
  const f = screen.frame
  return new HSRect(f.x + f.w / 2, f.y, f.w / 2, f.h)
}

// ---- save -----------------------------------------------------------------------------------

function saveLayout() {
  const entries = []
  for (const win of standardWindows()) {
    if (win.isFullscreen) continue // frame of a fullscreen window says nothing useful
    const scr = win.screen
    if (!scr) continue
    const f = win.frame, sf = scr.frame
    const space = win.spaces.find((s) => s.type === "desktop")
    entries.push({
      bundleID: win.application.bundleID,
      app: win.application.name,
      title: win.title,
      screen: scr.uuid,
      rect: { x: (f.x - sf.x) / sf.w, y: (f.y - sf.y) / sf.h, w: f.w / sf.w, h: f.h / sf.h },
      space: space ? space.uuid : null,
    })
  }
  const all = loadLayouts()
  all[profileKey()] = { saved: new Date().toISOString(), screens: hs.screen.all().map((s) => s.name), windows: entries }
  saveLayouts(all)
  notify(`Saved ${entries.length} windows for ${hs.screen.all().length} display(s)`)
}

// ---- restore --------------------------------------------------------------------------------

// Match by bundle ID + title first; fall back to the next unused entry of that app (Chrome's
// title is the tab title and changes constantly, so for it the fallback does most of the work).
function pickEntry(win, entries, used) {
  const free = entries.filter((e, i) => !used.has(i) && e.bundleID === win.application.bundleID)
  const hit = free.find((e) => e.title === win.title) || free[0]
  if (hit) used.add(entries.indexOf(hit))
  return hit
}

function placeWindow(win, entry) {
  const target = screenByUUID(entry.screen)
  if (!target) return
  const sf = target.frame
  const frame = new HSRect(sf.x + entry.rect.x * sf.w, sf.y + entry.rect.y * sf.h, entry.rect.w * sf.w, entry.rect.h * sf.h)
  const apply = () => { win.frame = frame }

  const space = entry.space && hs.screen.spaceForUUID(entry.space)
  const onSpace = space && win.spaces.some((s) => s.id === space.id)
  if (space && space.type === "desktop" && !onSpace && !win.isFullscreen) {
    win.moveToSpace(space).then(apply).catch((e) => { console.warn(`moveToSpace ${entry.app}: ${e}`); apply() })
  } else {
    apply()
  }
}

function restoreLayout(skipIDs = new Set()) {
  const layout = loadLayouts()[profileKey()]
  if (!layout) { console.log("no saved layout for this display combination"); return 0 }
  const used = new Set()
  let n = 0
  for (const win of standardWindows()) {
    if (win.isFullscreen || skipIDs.has(win.id)) continue
    const entry = pickEntry(win, layout.windows, used)
    if (entry) { placeWindow(win, entry); n++ }
  }
  return n
}

// ---- chrome: leave full screen, land on right half of the external display ------------------

function chromeToRightHalf(done) {
  const app = hs.application.matchingBundleID(CONFIG.chromeBundleID)
  const fs = app ? hs.window.windowsForApp(app).filter((w) => w.isFullscreen) : []
  if (!fs.length) return done(new Set())

  const ids = fs.map((w) => w.id)
  fs.forEach((w) => w.toggleFullscreen())

  let tries = 0
  const poll = hs.timer.doEvery(0.3, () => {
    const wins = ids.map((id) => hs.window.forID(id)).filter(Boolean)
    if (wins.some((w) => w.isFullscreen) && ++tries < 25) return
    poll.stop()
    hs.timer.doAfter(CONFIG.fullscreenExitSeconds, () => {
      const target = externalScreen()
      const desktop = target.spaces.find((s) => s.type === "desktop") // "Desktop 1" of that display
      for (const id of ids) {
        const w = hs.window.forID(id)
        if (!w) continue
        const place = () => { w.frame = rightHalf(target) }
        if (desktop && !w.spaces.some((s) => s.id === desktop.id)) {
          w.moveToSpace(desktop).then(place).catch((e) => { console.warn(`chrome moveToSpace: ${e}`); place() })
        } else {
          place()
        }
      }
      done(new Set(ids))
    })
  })
}

// ---- orchestration --------------------------------------------------------------------------

function applyAll() {
  // Chrome first so the layout restore does not fight it; Chrome's ex-fullscreen windows are skipped.
  chromeToRightHalf((skip) => {
    const n = restoreLayout(skip)
    notify(`Layout applied (${n} windows${skip.size ? `, ${skip.size} Chrome from full screen` : ""})`)
  })
}

let lastProfile = profileKey()
let debounce = null
hs.screen.on("change", () => {
  if (debounce) debounce.stop()
  debounce = hs.timer.doAfter(CONFIG.settleSeconds, () => {
    const p = profileKey()
    if (p === lastProfile) return
    lastProfile = p
    console.log("display set changed -> " + hs.screen.all().map((s) => s.name).join(", "))
    applyAll()
  })
})

hs.hotkey.bind(["ctrl", "alt"], "s", saveLayout)
hs.hotkey.bind(["ctrl", "alt"], "l", applyAll)
hs.hotkey.bind(["ctrl", "alt"], "c", () => chromeToRightHalf((skip) => notify(`Chrome: ${skip.size} window(s) left full screen`)))

console.log("Hammerspoon 2 layout config loaded; displays: " + hs.screen.all().map((s) => s.name).join(", "))
