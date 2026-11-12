import { EDITOR_ONLY } from './metering'

/** Fixed editor lighting so primitives are readable in Layout view. Not part of the document, and not metered. */
export function WorkLight() {
  return (
    <group userData={{ [EDITOR_ONLY]: true }}>
      <hemisphereLight args={['#ffffff', '#445566', 1.2]} />
      <directionalLight position={[5, 10, 7]} intensity={1.5} />
    </group>
  )
}
