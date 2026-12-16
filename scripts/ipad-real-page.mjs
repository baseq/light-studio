/* global window, document, addEventListener, getComputedStyle, innerWidth, innerHeight, HTMLSelectElement, HTMLInputElement, KeyboardEvent, DataTransfer */
// What scripts/ipad-real.mjs runs in the page: finding and reading controls by their accessible names (`window.ui`), and keeping the page's
// errors from then on (`window.__errors`). A name starting with ^ is a regular expression. Sent to the page as text, so it uses nothing from here.

function install() {
  window.__errors ??= (() => {
    const seen = []
    addEventListener('error', (e) => seen.push(String(e.message)))
    addEventListener('unhandledrejection', (e) => seen.push(String(e.reason)))
    const log = console.error
    console.error = (...a) => {
      seen.push(a.map(String).join(' ').slice(0, 500))
      log.apply(console, a)
    }
    return seen
  })()

  // Safari's driver on iPadOS 27 lifts a finger at the page's corner (0, 0), wherever it was (worked out on 2026-12-16). A real finger lifts
  // where it last was, so a lift far from there is put back, on the event itself: the app then sees what a person's finger gives.
  window.__lifts ??= (() => {
    const lifts = { movedBack: 0, most: 0 }
    const last = new Map()
    const keep = (e) => {
      if (e.pointerType !== 'touch') return
      last.set(e.pointerId, { clientX: e.clientX, clientY: e.clientY, x: e.clientX, y: e.clientY, pageX: e.pageX, pageY: e.pageY })
      lifts.most = Math.max(lifts.most, last.size)
    }
    addEventListener('pointerdown', keep, true)
    addEventListener('pointermove', (e) => last.has(e.pointerId) && keep(e), true)
    addEventListener('pointercancel', (e) => last.delete(e.pointerId), true)
    addEventListener('pointerup', (e) => {
      const at = last.get(e.pointerId)
      last.delete(e.pointerId)
      if (!at || Math.hypot(e.clientX - at.clientX, e.clientY - at.clientY) < 3) return
      lifts.movedBack++
      for (const [name, value] of Object.entries(at)) Object.defineProperty(e, name, { value, configurable: true })
    }, true)
    return lifts
  })()

  const ROLES = {
    button: 'button,[role=button]',
    radio: '[role=radio],input[type=radio]',
    checkbox: 'input[type=checkbox]',
    menuitem: '[role^=menuitem]',
    field: 'input:not([type=range]):not([type=checkbox]):not([type=radio]):not([type=file])',
    slider: 'input[type=range],[role=slider]',
    select: 'select',
    treeitem: '[role=treeitem]',
    output: 'output,[role=status]',
    menu: '[role=menu]',
  }
  const shown = (e) => {
    const r = e.getBoundingClientRect()
    return r.width > 0 && r.height > 0 && getComputedStyle(e).visibility !== 'hidden'
  }
  const nameOf = (e) => (e.getAttribute('aria-label') || e.labels?.[0]?.textContent || e.textContent || '').replace(/\s+/g, ' ').trim()
  const matches = (name, want) => (want.startsWith('^') ? new RegExp(want).test(name) : name === want)
  const all = (role, want) => [...document.querySelectorAll(ROLES[role])].filter((e) => shown(e) && (want === undefined || matches(nameOf(e), want)))
  const one = (role, want) => {
    const e = all(role, want)[0]
    if (!e) throw new Error(`No ${role} named "${want}"`)
    return e
  }
  // As a person's change: React listens for the native setter's value and the event.
  const setValue = (e, v, event) => {
    const type = e instanceof HTMLSelectElement ? HTMLSelectElement : HTMLInputElement
    Object.getOwnPropertyDescriptor(type.prototype, 'value').set.call(e, v)
    e.dispatchEvent(new Event(event, { bubbles: true }))
  }

  let wanted = null
  let reached = false
  let sheet = null
  let landed = {}
  document.addEventListener('click', (e) => (reached ||= !!wanted && (wanted.contains(e.target) || [...(wanted.labels ?? [])].some((l) => l.contains(e.target)))), true)

  window.ui = {
    /** A see-through sheet over everything that takes the next touch and remembers where it landed. */
    sheet: () => {
      sheet?.remove()
      landed = {}
      sheet = document.createElement('div')
      sheet.style.cssText = 'position:fixed;inset:0;z-index:99999;touch-action:none'
      for (const [event, as] of [['touchstart', 'touch'], ['pointerdown', 'down'], ['pointerup', 'up'], ['click', 'click']])
        sheet.addEventListener(event, (e) => {
          const at = e.touches?.[0] ?? e
          landed[as] ??= { x: Math.round(at.clientX), y: Math.round(at.clientY) }
        })
      document.body.append(sheet)
    },
    sheetSeen: () => {
      sheet?.remove()
      return { ...landed, page: { width: innerWidth, height: innerHeight, zoom: window.visualViewport?.scale } }
    },
    expectClick: () => {
      reached = false
    },
    gotClick: () => reached,
    forceClick: () => wanted.click(),
    has: (role, want) => all(role, want).length > 0,
    count: (role, want) => all(role, want).length,
    names: (role) => all(role).map(nameOf),
    text: (role, want) => one(role, want).innerText.trim(),
    value: (role, want) => one(role, want).value,
    checked: (role, want) => {
      const e = one(role, want)
      return e.checked === true || e.getAttribute('aria-checked') === 'true'
    },
    disabled: (role, want) => {
      const e = one(role, want)
      return e.disabled === true || e.getAttribute('aria-disabled') === 'true'
    },
    /** The middle of a control (scrolled into view in the settings), and whether a touch there reaches it. */
    spot: (role, want) => {
      const e = one(role, want)
      wanted = e
      if (e.closest('aside')) e.scrollIntoView({ block: 'center' })
      const r = e.getBoundingClientRect()
      const x = r.x + r.width / 2
      const y = r.y + r.height / 2
      const top = document.elementFromPoint(x, y)
      return { element: e, x, y, right: r.right, hit: !!top && (e.contains(top) || top.contains(e) || [...(e.labels ?? [])].some((l) => l.contains(top))) }
    },
    /** The middle of the element with this accessible name, whatever it is (the plan's handles). */
    middle: (name) => {
      const r = document.querySelector(`[aria-label=${JSON.stringify(name)}]`).getBoundingClientRect()
      return { x: r.x + r.width / 2, y: r.y + r.height / 2 }
    },
    /** A value typed into a field, then Return. The on-screen keyboard is not used. */
    type: (want, v) => {
      const e = one('field', want)
      e.focus()
      setValue(e, String(v), 'input')
      e.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
      e.blur()
      return true
    },
    choose: (want, label) => {
      const e = one('select', want)
      const o = [...e.options].find((x) => (x.label || x.text) === label)
      if (!o) throw new Error(`No choice "${label}" in ${want}`)
      setValue(e, o.value, 'change')
      return true
    },
    notice: () => document.querySelector('[aria-label=Notice]')?.innerText.trim() ?? '',
    settings: () => document.querySelector('aside[aria-label=Settings]')?.innerText ?? '',
    says: (text) => document.body.innerText.includes(text),
    /** Hands the app a model file, as the file picker would. */
    importModel: (name, base64) => {
      const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))
      const data = new DataTransfer()
      data.items.add(new File([bytes], name, { type: 'model/gltf-binary' }))
      const input = [...document.querySelectorAll('input[type=file]')].find((i) => /gl(b|tf)/.test(i.accept))
      if (!input) throw new Error('The model file field is not on the page')
      input.files = data.files
      input.dispatchEvent(new Event('change', { bubbles: true }))
      return true
    },
    /** How many different colours part of the picture has: a black, white or blank one has one or two. */
    colours: () => {
      const p = window.__lightStudioE2E.canvasPixels({ x: innerWidth * 0.25, y: innerHeight * 0.3, width: innerWidth * 0.3, height: innerHeight * 0.4 })
      const seen = new Set()
      for (let i = 0; p && i < p.data.length; i += 4) seen.add((p.data[i] << 16) | (p.data[i + 1] << 8) | p.data[i + 2])
      return seen.size
    },
  }
}

export const PAGE = `(${install.toString()})()`
