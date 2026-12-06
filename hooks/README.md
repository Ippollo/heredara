# Hooks

Custom React hooks for shared logic across components.

## Available Hooks

### `useAudioRecorder`

Manages audio recording state, MediaRecorder, and visualization.

```typescript
const { timer, analyser, startRecording, stopRecording, cleanup } =
  useAudioRecorder({
    selectedInputId: "default", // mic deviceId; "default" uses the browser's default mic (not persisted)
    onRecordingComplete: (blob, duration) => {},
    setRecorderState: (state) => {},
  });
```

### `useImageCache`

Module-level cache of image object URLs (not a React hook). Keeps one URL per entry and image type so views don't re-create them on every render. Oldest entries are forgotten at the size limit; their URLs are not revoked.

```typescript
import {
  getCachedImageUrl, // (entryId, type, blob?) => url | null; creates a URL from blob if given
  updateCachedImage, // (entryId, type, blob) => url; replace after the image changes
  removeCachedImage, // (entryId, type); when an image is deleted
  clearEntryCacheImages, // (entryId); when an entry is deleted
  clearAllCachedImages, // (); on sign-out
  getCacheSize, // (); debugging
} from "./useImageCache";
```

### `useMentorChat`

Text-based mentor chat with streaming responses.

```typescript
const { messages, isStreaming, sendMessage, clearHistory } = useMentorChat({
  systemInstruction: "...",
  coreProfile,
});
```

### `usePinnedInsights`

Manages pinned mentor insights with localStorage persistence.

```typescript
const { pinnedIds, pinnedCount, togglePin, isPinned, showToast } =
  usePinnedInsights();
```

### `useSecurity`

The app lock: a 4-digit passcode that hides the app behind the lock screen. It does not
encrypt anything. `useIdleLock` locks it again after 5 minutes without input.

```typescript
const { isLocked, isAppLoaded, hasPasscode, handleUnlock, lockApp, updatePasscodeConfig } =
  useSecurity(user);
```

### `useTimeBasedCache`

Generic cache with TTL expiration.

```typescript
const { get, set, clear } = useTimeBasedCache<T>(key, ttlMs);
```

## Usage Guidelines

1. **Keep hooks focused** - One responsibility per hook
2. **Cleanup on unmount** - Release resources in cleanup functions
3. **Memoize callbacks** - Use `useCallback` for stable references
4. **Handle errors** - Provide fallback states for failures
