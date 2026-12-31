export default function warm() {
  const at = performance.now();
  new Intl.DateTimeFormat('ko', { month: 'long', day: 'numeric', weekday: 'long' }).format(new Date());
  console.log(`G|globalSetup ${(performance.now() - at).toFixed(0)}`);
}
