import { Grid } from '@react-three/drei'

export function GridFloor() {
  return (
    <Grid
      args={[10, 10]}
      infiniteGrid
      cellSize={1}
      cellThickness={0.6}
      cellColor="#6b7280"
      sectionSize={5}
      sectionThickness={1.2}
      sectionColor="#9ca3af"
      fadeDistance={60}
      fadeStrength={1.5}
      raycast={() => null}
    />
  )
}
