export function shouldFadeAndDismissAfterPraise(latestQueueLength: number): boolean {
  return latestQueueLength === 0;
}
