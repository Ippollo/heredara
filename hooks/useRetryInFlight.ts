import { useSyncExternalStore } from 'react';
import { isRetryInFlight, subscribeToRetries } from '../services/entryRetryTracker';

/** Whether this entry is being retried now, whoever started it. */
export const useRetryInFlight = (entryId: string): boolean =>
    useSyncExternalStore(subscribeToRetries, () => isRetryInFlight(entryId));
