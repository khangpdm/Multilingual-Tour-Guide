export function observeChart(chart: HTMLDivElement | null) {
  if (!chart || typeof IntersectionObserver === 'undefined') return

  chart.classList.add('dashboard-chart-waiting')
  const observer = new IntersectionObserver(([entry]) => {
    if (!entry?.isIntersecting || entry.intersectionRatio < 0.15) return
    chart.classList.remove('dashboard-chart-waiting')
    observer.disconnect()
  }, { threshold: 0.15 })
  observer.observe(chart)

  return () => {
    observer.disconnect()
    chart.classList.remove('dashboard-chart-waiting')
  }
}
