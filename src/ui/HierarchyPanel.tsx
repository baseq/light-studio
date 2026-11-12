import { Eye, EyeOff, TriangleAlert, Video } from 'lucide-react'
import { useShallow } from 'zustand/react/shallow'
import { setVisible } from '../core/scene/edit'
import { childrenOf } from '../core/scene/tree'
import { useModelStatus } from '../engine/assets/modelStatus'
import { activeShot, useResolvedNode } from '../store/resolvedNode'
import { useDocumentStore } from '../store/documentStore'
import { useEditorStore } from '../store/editorStore'
import { Button } from './components/ui/button'
import { cn } from './lib/utils'

function Row({ id, depth }: { id: string; depth: number }) {
  const node = useResolvedNode(id)
  const childIds = useDocumentStore(useShallow((s) => childrenOf(s.doc, id)))
  const selected = useEditorStore((s) => s.selectedId === id)
  const readOnly = useDocumentStore((s) => s.readOnly)
  const isActiveCamera = useDocumentStore((s) => s.doc.activeCameraId === id)
  const missing = useModelStatus(id)?.state === 'missing'
  if (!node) return null
  const select = () => useEditorStore.getState().select(id)
  return (
    <>
      <div
        role="treeitem"
        aria-level={depth + 1}
        aria-selected={selected}
        aria-label={node.name}
        data-node-id={id}
        tabIndex={0}
        onClick={select}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault()
            select()
          }
        }}
        style={{ paddingLeft: 8 + depth * 16 }}
        className={cn('flex min-h-11 cursor-pointer items-center justify-between gap-2 rounded-md pr-1 text-sm', selected ? 'bg-primary text-primary-foreground' : 'hover:bg-accent', !node.visible && 'opacity-60')}
      >
        <span className="flex min-w-0 items-center gap-1">
          {missing && <TriangleAlert role="img" aria-label="Missing file" size={16} className="shrink-0 text-destructive" />}
          <span className="truncate">{node.name}</span>
          {isActiveCamera && <Video role="img" aria-label="Active camera" size={16} className="shrink-0" />}
        </span>
        <Button
          variant="ghost"
          aria-label={`${node.visible ? 'Hide' : 'Show'} ${node.name}`}
          disabled={readOnly}
          onClick={(e) => {
            e.stopPropagation()
            useDocumentStore.getState().apply((d) => setVisible(d, activeShot(), id, !node.visible))
          }}
        >
          {node.visible ? <Eye size={18} /> : <EyeOff size={18} />}
        </Button>
      </div>
      {childIds.map((c) => (
        <Row key={c} id={c} depth={depth + 1} />
      ))}
    </>
  )
}

export function HierarchyPanel() {
  const rootIds = useDocumentStore(useShallow((s) => childrenOf(s.doc, null)))
  return (
    <div role="tree" aria-label="Hierarchy" className="flex flex-col gap-1 p-2">
      {rootIds.length === 0 && <p className="p-2 text-sm text-muted-foreground">Empty scene</p>}
      {rootIds.map((id) => (
        <Row key={id} id={id} depth={0} />
      ))}
    </div>
  )
}
