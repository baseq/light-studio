/** Fixed editor lighting so primitives are readable. Not part of the document. */
export function WorkLight() {
  return (
    <>
      <hemisphereLight args={['#ffffff', '#445566', 1.2]} />
      <directionalLight position={[5, 10, 7]} intensity={1.5} />
    </>
  )
}
