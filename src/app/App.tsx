import { useEffect, useLayoutEffect, useMemo, useState } from 'react'
import { AssetCacheProvider } from '../engine/assets/AssetCacheProvider'
import { createAssetCache } from '../engine/assets/assetCache'
import { equirectUpIrradiance } from '../core/light/equirect'
import type { Vec3 } from '../core/schema/types'
import { decodeHdri, HdriError, isExr } from '../engine/assets/hdri'
import { parseModel } from '../engine/assets/loaders'
import { Viewport } from '../engine/Viewport'
import { sha256Hex } from '../storage/sha256'
import type { BundledHdri } from '../ui/EnvironmentPanel'
import { importHdriFile } from '../ui/importHdri'
import { importModelFile } from '../ui/importModel'
import { AppShell } from '../ui/AppShell'
import { Button } from '../ui/components/ui/button'
import { RecoveryDialog } from '../ui/RecoveryDialog'
import { SaveIndicator } from '../ui/SaveIndicator'
import { SceneMenu } from '../ui/SceneMenu'
import { deviceStorage, readLayoutChoice } from '../ui/stage/layoutSetting'
import { hideBootLoader } from './bootLoader'
import { StorageSelfTest } from './StorageSelfTest'
import { READ_ONLY_BANNER } from './sceneSession'
import { useSceneSession } from './useSceneSession'

/** The bundled HDRIs, from the manifest served with the app (precached, so it works offline). An unreadable manifest means none. */
function useBundledHdris(): BundledHdri[] {
  const [list, setList] = useState<BundledHdri[]>([])
  useEffect(() => {
    let current = true
    fetch(`${import.meta.env.BASE_URL}hdri/manifest.json`)
      .then((r) => (r.ok ? (r.json() as Promise<BundledHdri[]>) : []))
      .then((m) => current && setList(m.map(({ name, label, defaultLux }) => ({ name, label, defaultLux }))))
      .catch(() => {})
    return () => {
      current = false
    }
  }, [])
  return list
}

const getBuiltin = async (name: string): Promise<ArrayBuffer> => {
  const r = await fetch(`${import.meta.env.BASE_URL}hdri/${encodeURIComponent(name)}.hdr`)
  if (!r.ok) throw new Error(`HTTP ${r.status}`)
  return r.arrayBuffer()
}

/** Decodes the file (throws HdriError when it is not an image or is too large) and checks there is light to normalise by. */
const parseHdri = async (data: ArrayBuffer) => {
  if (!(equirectUpIrradiance(decodeHdri(data)) > 0)) throw new HdriError('invalid', 'The image has no light above the horizon')
  return { ext: isExr(data) ? ('exr' as const) : ('hdr' as const) }
}

/**
 * The screen, read once at start: the classic layout, or the M3 stage screen (`?layout=new` or the scene menu's choice stored on the
 * device), which also turns on press-and-hold and the rings in the viewport.
 */
const LAYOUT = readLayoutChoice(window.location.search, deviceStorage())

function SceneApp() {
  const session = useSceneSession()
  const { assets } = session
  // The engine and the import flow get their file access from here, so neither imports storage.
  // One cache for the life of the app. Bundled HDRIs come from the app's own origin and need no storage. Stored files are read through the current
  // asset store, which is set (or cleared) as the session gains or loses it: with none, lookups are 'unavailable', which shows as loading, not
  // missing, and what is already loaded stays on screen (a scene that stops being saved stays open, read-only).
  const cache = useMemo(() => createAssetCache({ getBlob: null, parseModel, getBuiltin }), [])
  useLayoutEffect(() => {
    cache.setBlobSource(assets ? (id) => assets.get(id) : null)
  }, [cache, assets])
  const onImportModel = useMemo(() => (assets ? (file: File, at?: Vec3) => importModelFile(file, { assets, parseModel, hash: sha256Hex }, at) : null), [assets])
  const onImportHdri = useMemo(() => (assets ? (file: File) => importHdriFile(file, { assets, parseHdri, hash: sha256Hex }) : null), [assets])
  const bundledHdris = useBundledHdris()
  // The start-up loader (index.html) stays until the scene has opened, or failed to so the banner and Retry can be seen.
  useEffect(() => {
    if (!session.booting) hideBootLoader()
  }, [session.booting])
  return (
    <AssetCacheProvider cache={cache}>
      <AppShell
        layout={LAYOUT}
        viewport={<Viewport holdGestures={LAYOUT === 'stages'} />}
        onImportModel={onImportModel}
        bundledHdris={bundledHdris}
        onImportHdri={onImportHdri}
        sceneMenu={
          <SceneMenu storage={session.storage} sceneId={session.sceneId} onNew={session.newScene} onOpen={session.openById} onDelete={session.deleteCurrent} layout={LAYOUT} />
        }
        saveIndicator={session.autosave ? <SaveIndicator autosave={session.autosave} /> : session.booting ? <span role="status" className="text-sm text-muted-foreground">Opening your scene…</span> : null}
        banner={session.banner}
        bannerAction={
          session.bootFailed ? (
            <Button onClick={() => void session.retryBoot()}>Retry</Button>
          ) : session.banner === READ_ONLY_BANNER ? (
            <Button onClick={() => window.location.reload()}>Reload</Button>
          ) : null
        }
        dialog={session.recovery && <RecoveryDialog recovery={session.recovery} onStartNew={session.startNewFromRecovery} onDelete={session.deleteRecovered} />}
      />
    </AssetCacheProvider>
  )
}

export function App() {
  if (new URLSearchParams(window.location.search).has('storage-test')) return <StorageSelfTestPage />
  return <SceneApp />
}

function StorageSelfTestPage() {
  useEffect(hideBootLoader, [])
  return <StorageSelfTest />
}
