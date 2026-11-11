import { useMemo } from 'react'
import { AssetCacheProvider } from '../engine/assets/AssetCacheProvider'
import { createAssetCache } from '../engine/assets/assetCache'
import { parseModel } from '../engine/assets/loaders'
import { Viewport } from '../engine/Viewport'
import { sha256Hex } from '../storage/sha256'
import { importModelFile } from '../ui/importModel'
import { AppShell } from '../ui/AppShell'
import { Button } from '../ui/components/ui/button'
import { RecoveryDialog } from '../ui/RecoveryDialog'
import { SaveIndicator } from '../ui/SaveIndicator'
import { SceneMenu } from '../ui/SceneMenu'
import { StorageSelfTest } from './StorageSelfTest'
import { useSceneSession } from './useSceneSession'

function SceneApp() {
  const session = useSceneSession()
  const { assets } = session
  // The engine and the import flow get their file access from here, so neither imports storage.
  const cache = useMemo(() => (assets ? createAssetCache({ getBlob: (id) => assets.get(id), parseModel }) : null), [assets])
  const onImportModel = useMemo(() => (assets ? (file: File) => importModelFile(file, { assets, parseModel, hash: sha256Hex }) : null), [assets])
  return (
    <AssetCacheProvider cache={cache}>
      <AppShell
        viewport={<Viewport />}
        onImportModel={onImportModel}
        sceneMenu={
          <SceneMenu storage={session.storage} sceneId={session.sceneId} onNew={session.newScene} onOpen={session.openById} onDelete={session.deleteCurrent} />
        }
        saveIndicator={session.autosave && <SaveIndicator autosave={session.autosave} />}
        banner={session.banner}
        bannerAction={session.bootFailed && <Button onClick={() => void session.retryBoot()}>Retry</Button>}
        dialog={session.recovery && <RecoveryDialog recovery={session.recovery} onStartNew={session.startNewFromRecovery} />}
      />
    </AssetCacheProvider>
  )
}

export function App() {
  if (new URLSearchParams(window.location.search).has('storage-test')) return <StorageSelfTest />
  return <SceneApp />
}
