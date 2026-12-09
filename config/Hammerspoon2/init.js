// Hammerspoon 2 config (JavaScript). Linked to ~/.config/Hammerspoon2/init.js by `make install`.
//
// Docking workflow:
//   1. Plug in / unplug a display -> after it settles, the layout saved for that display
//      combination is re-applied (position, size, and desktop/Space of each window).
//   2. Docked: Chrome windows in native full screen leave it (macOS returns them to the desktop they
//      came from) and are placed on the right half of the external display.
//      Undocked: those same windows go back into full screen.
//
// Hotkeys:  ctrl+alt+S  save current layout for the connected displays
//           ctrl+alt+L  re-apply the saved layout now (incl. the Chrome step for the current state)
//           ctrl+alt+C  only the Chrome step (docked: leave full screen; undocked: re-enter it)
//
// layouts.json / state.json live next to this file (machine-local, not in the dotfiles repo).
// Needs Accessibility permission for Hammerspoon 2. Spaces handling uses private macOS APIs.

const CONFIG = {
  layoutFile: hs.appinfo.configDir + "/layouts.json",
  stateFile: hs.appinfo.configDir + "/state.json", // Chrome window IDs taken out of full screen
  chromeBundleID: "com.google.Chrome",
  settleSeconds: 3, // wait after a display change before acting (macOS fires several events)
  fullscreenExitSeconds: 1.2, // let the Space animation finish before moving the window
  autoLayout: true, // on display change: re-apply the saved window layout
  autoChrome: true, // on display change: Chrome leaves/re-enters full screen
  restoreSpaces: false, // also move windows back to the desktop (Space) saved with the layout; off: windows stay on their Space
  chromeRetrySeconds: [6, 15], // re-check Chrome this long after the first attempt following a dock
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

// IDs of Chrome windows we took out of full screen when docking, so undocking can put them back.
// Persisted so a Hammerspoon restart in between does not forget them (IDs last while Chrome runs).
function loadState() {
  if (!hs.fs.exists(CONFIG.stateFile)) return { chromeFullscreenIDs: [] }
  try { return JSON.parse(hs.fs.read(CONFIG.stateFile)) } catch (e) { return { chromeFullscreenIDs: [] } }
}
const saveState = (st) => hs.fs.write(CONFIG.stateFile, JSON.stringify(st), false)

// Debug aid: log the Space order per display and where kitty's windows are, to tell whether macOS or
// this script reorders desktops (compare the lines before and after a dock/undock).
function logSpaces(tag) {
  try {
    const per = hs.screen.all().map((sc) => `${sc.name}: [${sc.spaces.map((sp) => `${sp.type === "desktop" ? "D" + sp.desktopNumber : "FS"}#${sp.id}`).join(" ")}]`)
    const app = hs.application.matchingName("kitty")
    const kit = app ? hs.window.windowsForApp(app).map((w) => `${w.id}@${w.spaces.map((sp) => sp.id).join(",")}`) : []
    console.log(`spaces[${tag}] ${per.join(" | ")}; kitty windows: ${kit.join(" ") || "none"}`)
  } catch (e) { console.warn("logSpaces: " + e) }
}

const standardWindows = () => hs.window.allWindows().filter((w) => w.isStandard && !w.isMinimized)

const rightHalf = (screen) => {
  const f = screen.frame
  return new HSRect(f.x + f.w / 2, f.y, f.w / 2, f.h)
}

// ---- save -----------------------------------------------------------------------------------

function saveLayout() {
  const entries = []
  const everything = hs.window.allWindows()
  console.log(`save: ${everything.length} windows total, ${standardWindows().length} standard & not minimized`)
  for (const win of everything.filter((w) => !standardWindows().some((x) => x.id === w.id))) {
    console.log(`save: skipping ${win.application.name} "${win.title}" (standard=${win.isStandard}, minimized=${win.isMinimized}, subrole=${win.subrole})`)
  }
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

  const space = CONFIG.restoreSpaces && entry.space && hs.screen.spaceForUUID(entry.space)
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
  const all = app ? hs.window.windowsForApp(app) : []
  const fs = all.filter((w) => w.isFullscreen)
  console.log(`chrome: ${all.length} window(s) seen, ${fs.length} in full screen`)
  if (!fs.length) return done(new Set())

  const ids = fs.map((w) => w.id)
  fs.forEach((w) => console.log(`chrome: toggleFullscreen(${w.id}) -> ${w.toggleFullscreen()}`))

  let tries = 0
  const poll = hs.timer.doEvery(0.3, () => {
    const wins = ids.map((id) => hs.window.forID(id)).filter(Boolean)
    if (wins.some((w) => w.isFullscreen) && ++tries < 25) return
    poll.stop()
    console.log(`chrome: left full screen: ${!wins.some((w) => w.isFullscreen)} (after ${tries} polls)`)
    hs.timer.doAfter(CONFIG.fullscreenExitSeconds, () => {
      const target = externalScreen()
      const desktop = target.spaces.find((s) => s.type === "desktop") // "Desktop 1" of that display
      for (const id of ids) {
        const w = hs.window.forID(id)
        if (!w) continue
        const place = () => { w.frame = rightHalf(target) }
        // Leaving full screen normally lands the window on the desktop it came from; only move it
        // when that desktop belongs to a different display than the target.
        const onTarget = w.spaces.some((s) => s.screen && s.screen.uuid === target.uuid)
        if (desktop && !onTarget) {
          w.moveToSpace(desktop).then(place).catch((e) => { console.warn(`chrome moveToSpace: ${e}`); place() })
        } else {
          place()
        }
      }
      const st = loadState()
      st.chromeFullscreenIDs = [...new Set([...(st.chromeFullscreenIDs || []), ...ids])]
      saveState(st)
      done(new Set(ids))
    })
  })
}

// ---- chrome: undocked -> back into full screen ----------------------------------------------

function chromeBackToFullscreen(done = () => {}) {
  const st = loadState()
  const ids = st.chromeFullscreenIDs || []
  const wins = ids.map((id) => hs.window.forID(id)).filter(Boolean)
  const todo = wins.filter((w) => !w.isFullscreen)
  console.log(`chrome: ${ids.length} remembered, ${wins.length} still exist, ${todo.length} to re-enter full screen`)
  if (!todo.length) {
    if (ids.length) { st.chromeFullscreenIDs = []; saveState(st) } // nothing left to do (or windows are gone)
    return done(new Set(ids))
  }
  todo.forEach((w) => console.log(`chrome: toggleFullscreen(${w.id}) -> ${w.toggleFullscreen()}`))

  let tries = 0
  const poll = hs.timer.doEvery(0.3, () => {
    const now = ids.map((id) => hs.window.forID(id)).filter(Boolean)
    if (now.some((w) => !w.isFullscreen) && ++tries < 25) return
    poll.stop()
    const ok = !now.some((w) => !w.isFullscreen)
    console.log(`chrome: back in full screen: ${ok} (after ${tries} polls)`)
    if (ok) { st.chromeFullscreenIDs = []; saveState(st) } // keep the IDs if it failed so a retry can try again
    done(new Set(ids))
  })
}

// ---- orchestration --------------------------------------------------------------------------

// Docked = any non-built-in display is connected (also true in clamshell mode, where the external
// display is the only one).
const isBuiltIn = (s) => /built-?in/i.test(s.name)
const isDocked = () => hs.screen.all().some((s) => !isBuiltIn(s))

function applyAll() {
  logSpaces("before apply")
  if (isDocked()) {
    // Chrome first so the layout restore does not fight it; Chrome's ex-fullscreen windows are skipped.
    const step = CONFIG.autoChrome ? chromeToRightHalf : (cb) => cb(new Set())
    step((skip) => {
      const n = CONFIG.autoLayout ? restoreLayout(skip) : 0
      logSpaces("after apply")
      notify(`Layout applied (${n} windows${skip.size ? `, ${skip.size} Chrome from full screen` : ""})`)
    })
  } else {
    // Undocked: restore the layout for the laptop display, then send Chrome back into full screen.
    const remembered = new Set(loadState().chromeFullscreenIDs || [])
    const n = CONFIG.autoLayout ? restoreLayout(remembered) : 0
    const step = CONFIG.autoChrome ? chromeBackToFullscreen : (cb) => cb(new Set())
    step((ids) => {
      logSpaces("after apply")
      notify(`Layout applied (${n} windows${ids.size ? `, ${ids.size} Chrome to full screen` : ""})`)
    })
  }
}

const chromeStep = (cb) => (isDocked() ? chromeToRightHalf(cb) : chromeBackToFullscreen(cb))


let lastProfile = profileKey()
let debounce = null
hs.screen.on("change", () => {
  logSpaces("change event")
  if (debounce) debounce.stop()
  debounce = hs.timer.doAfter(CONFIG.settleSeconds, () => {
    const p = profileKey()
    if (p === lastProfile) return
    lastProfile = p
    console.log("display set changed -> " + hs.screen.all().map((s) => s.name).join(", "))
    applyAll()
    // macOS is often still shuffling displays/Spaces at this point and the first attempt can be a
    // no-op, so check again later; both Chrome steps do nothing when there is nothing left to do.
    for (const delay of CONFIG.chromeRetrySeconds) {
      hs.timer.doAfter(delay, () => {
        if (CONFIG.autoChrome && profileKey() === p) chromeStep((ids) => { if (ids.size) console.log(`chrome retry handled ${ids.size} window(s)`) })
      })
    }
  })
})

// Debug: what does Hammerspoon see per running app? (ctrl+alt+D, output in the console)
function dumpWindows() {
  const seen = new Set(hs.window.allWindows().map((w) => w.id))
  console.log(`dump: allWindows() returned ${seen.size} windows; current space(s): ${hs.screen.all().map((sc) => sc.currentSpace && `${sc.name}#${sc.currentSpace.id}`).join(", ")}`)
  for (const app of hs.application.runningApplications()) {
    let wins = []
    try { wins = hs.window.windowsForApp(app) } catch (e) { console.log(`dump: ${app.name}: windowsForApp failed: ${e}`); continue }
    if (!wins.length) continue
    for (const w of wins) {
      console.log(`dump: ${app.name} | "${w.title}" | id=${w.id} inAll=${seen.has(w.id)} standard=${w.isStandard} subrole=${w.subrole} min=${w.isMinimized} fs=${w.isFullscreen} spaces=${w.spaces.map((sp) => sp.id).join(",")}`)
    }
  }
  const kitty = hs.application.matchingName("kitty")
  console.log(`dump: kitty app found: ${!!kitty}${kitty ? `, windowsForApp=${hs.window.windowsForApp(kitty).length}` : ""}`)
}

hs.hotkey.bind(["ctrl", "alt"], "d", dumpWindows)
hs.hotkey.bind(["ctrl", "alt"], "s", saveLayout)
hs.hotkey.bind(["ctrl", "alt"], "l", applyAll)
hs.hotkey.bind(["ctrl", "alt"], "c", () => chromeStep((ids) => notify(`Chrome: ${ids.size} window(s) handled`)))

console.log("Hammerspoon 2 layout config loaded; displays: " + hs.screen.all().map((s) => s.name).join(", "))
