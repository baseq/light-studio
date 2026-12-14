import { SlidersHorizontal } from 'lucide-react'
import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { useDocumentStore } from '../../store/documentStore'
import { useEditorStore } from '../../store/editorStore'
import { Button } from '../components/ui/button'
import { MenuBackdrop } from '../MenuBackdrop'
import { Popup } from '../Popup'
import { optionItems, runRingItem } from './stageRings'

/**
 * The top bar's Options button and its menu (rings-add-only design, rule 2): the current stage's view settings and Snap settings, which the
 * add rings no longer hold. Each item works and shows its state as its ring item did (on, disabled, the reason it is disabled). A pick runs
 * the item and closes the menu; Escape or a tap outside closes it and puts focus back on the button (Escape goes no further: it does not also
 * deselect).
 */
export function OptionsMenu({ showQuality, showSnap }: { showQuality(): void; showSnap(): void }) {
  const [open, setOpen] = useState(false)
  const anchor = useRef<HTMLButtonElement>(null)
  const stage = useEditorStore((s) => s.stage)
  // What the items show (on, disabled) is read when they are built: follow it here so an open menu stays current.
  useEditorStore(useShallow((s) => [s.viewMode, s.clay, s.viewLayout, s.depthOfField, s.falseColour, s.depthOfFieldUnavailable, s.falseColourUnavailable]))
  useDocumentStore((s) => s.doc.activeCameraId)
  const reasonId = useId()
  // After a pick, focus goes back to the button unless the pick moved it somewhere (a sheet opened): it would fall to the page (old minor E7).
  const refocus = useRef(false)
  useEffect(() => {
    if (open || !refocus.current) return
    refocus.current = false
    const timer = setTimeout(() => {
      const at = document.activeElement
      if (at === null || at === document.body || !at.isConnected) anchor.current?.focus()
    }, 0)
    return () => clearTimeout(timer)
  }, [open])
  const close = useCallback(() => {
    setOpen(false)
    anchor.current?.focus()
  }, [])
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.stopPropagation()
      close()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [open, close])
  const items = optionItems(stage)
  const reasons = [...new Set(items.flatMap((i) => (i.disabled && i.reason ? [i.reason] : [])))]
  return (
    <div className={open ? 'relative z-[35]' : 'relative'}>
      {open && <MenuBackdrop onClose={close} />}
      <div className="pointer-events-auto rounded-full border border-border bg-card/90 p-1 shadow-md backdrop-blur-sm">
        <Button ref={anchor} variant="ghost" className="size-11 rounded-full p-0" aria-label="Options" title="Options" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}>
          <SlidersHorizontal size={20} />
        </Button>
      </div>
      {open && (
        <Popup anchor={anchor} className="min-w-52 p-1">
          <div role="menu" aria-label="Options" className="flex flex-col gap-1">
            {items.map((item) => (
              <Button
                key={item.id}
                role={item.on === undefined ? 'menuitem' : 'menuitemcheckbox'}
                aria-checked={item.on}
                // Only a disabled item's reason is shown, so only it is described (old minor E9: no dangling id).
                aria-describedby={item.disabled && item.reason ? `${reasonId}-${reasons.indexOf(item.reason)}` : undefined}
                disabled={item.disabled}
                variant={item.on ? 'active' : 'ghost'}
                className="justify-start"
                onClick={() => {
                  refocus.current = true
                  setOpen(false)
                  runRingItem(item.id, { floorPoint: null, nodeId: null, showQuality, showSnap })
                }}
              >
                {item.label}
              </Button>
            ))}
            {reasons.map((r, i) => (
              <span key={r} id={`${reasonId}-${i}`} className="px-3 pb-1 text-xs text-muted-foreground">
                {r}
              </span>
            ))}
          </div>
        </Popup>
      )}
    </div>
  )
}
