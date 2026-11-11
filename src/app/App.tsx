import { Viewport } from '../engine/Viewport'
import { AppShell } from '../ui/AppShell'
import { Button } from '../ui/components/ui/button'
import { RecoveryDialog } from '../ui/RecoveryDialog'
import { SaveIndicator } from '../ui/SaveIndicator'
import { SceneMenu } from '../ui/SceneMenu'
import { StorageSelfTest } from './StorageSelfTest'
import { useSceneSession } from './useSceneSession'

function SceneApp() {
  const session = useSceneSession()
  return (
    <AppShell
      viewport={<Viewport />}
      sceneMenu={
        <SceneMenu storage={session.storage} sceneId={session.sceneId} onNew={session.newScene} onOpen={session.openById} onDelete={session.deleteCurrent} />
      }
      saveIndicator={session.autosave && <SaveIndicator autosave={session.autosave} />}
      banner={session.banner}
      bannerAction={session.bootFailed && <Button onClick={() => void session.retryBoot()}>Retry</Button>}
      dialog={session.recovery && <RecoveryDialog recovery={session.recovery} onStartNew={session.startNewFromRecovery} />}
    />
  )
}

export function App() {
  if (new URLSearchParams(window.location.search).has('storage-test')) return <StorageSelfTest />
  return <SceneApp />
}
