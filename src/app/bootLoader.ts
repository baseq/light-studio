/**
 * The start-up loader is plain HTML in index.html, so it shows the moment the page arrives, before the script bundle has loaded. The app
 * hides it once the scene has opened (or failed to): it fades out, stops catching input at once, and is removed when the fade ends, or
 * after a short fallback when no transition runs (reduced motion, a background tab).
 */
export function hideBootLoader(): void {
  const el = document.getElementById('boot-loader')
  if (!el || el.classList.contains('boot-loader-hidden')) return
  el.classList.add('boot-loader-hidden')
  el.style.pointerEvents = 'none'
  const remove = () => el.remove()
  el.addEventListener('transitionend', remove, { once: true })
  setTimeout(remove, 600)
}
