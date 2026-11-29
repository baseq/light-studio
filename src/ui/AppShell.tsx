import { StageShell, type ShellProps } from './stage/StageShell'

/** The app's screen: the stage screen (M3), the same on every device (see StageShell). */
export function AppShell(props: ShellProps) {
  return <StageShell {...props} />
}
