import { QueryClient, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';

import { getDiscoveryBridge } from '/@/renderer/features/discovery/api/discovery-api';
import { usePlayerMuted, usePlayerVolume } from '/@/renderer/store';
import { logger } from '/@/renderer/utils/logger';
import { PreviewRequest, PreviewSource } from '/@/shared/types/discovery-types';

/**
 * Clip URLs are signed by the provider and can expire, so a cached preview is
 * reused for a day rather than forever.
 */
const PREVIEW_STALE_TIME_MS = 24 * 60 * 60 * 1000;

const previewQueryKey = (request: PreviewRequest) =>
    [
        'discovery',
        'preview',
        // Provider and album both change which clip wins, so they belong in the
        // key. Without provider the Deezer retry would hit the cached iTunes
        // result and never actually retry.
        request.provider ?? 'any',
        request.artist,
        request.title,
        request.album ?? '',
        request.durationMs ?? 0,
    ] as const;

/**
 * One preview plays at a time for the whole page, whichever control started it,
 * so the element and the playback state below live at module scope: every caller
 * of the hook drives the same clip and observes the same state.
 */
type PreviewOwner = symbol;

type PreviewState = {
    /** The preview the page is playing, or null when nothing plays. */
    activeId: null | string;
    /** Previews that failed to resolve or decode this session. */
    unavailableIds: string[];
};

const INITIAL_STATE: PreviewState = { activeId: null, unavailableIds: [] };

let state: PreviewState = INITIAL_STATE;
let element: HTMLAudioElement | null = null;
const listeners = new Set<() => void>();
/** Incremented per resolve so a superseded lookup cannot start its clip. */
let latestRequest = 0;
let appVolume = 100;
let appMuted = false;

/** Remembers what produced the loaded clip, so a decode failure can retry once. */
let activePreview: null | {
    fellBack: boolean;
    id: string;
    owner: PreviewOwner;
    provider: 'deezer' | 'itunes';
    queryClient: QueryClient;
    request: PreviewRequest;
} = null;

/**
 * Which hook instance started the current clip. A control that unmounts stops
 * only its own preview, not one another control started.
 */
let activeOwner: null | PreviewOwner = null;

const publish = (next: Partial<PreviewState>) => {
    state = { ...state, ...next };

    for (const listener of listeners) {
        listener();
    }
};

const subscribe = (listener: () => void) => {
    listeners.add(listener);

    return () => {
        listeners.delete(listener);
    };
};

const getSnapshot = () => state;

const applyVolume = () => {
    if (!element) {
        return;
    }

    element.muted = appMuted;
    element.volume = appVolume / 100;
};

const resetElement = (audio: HTMLAudioElement) => {
    audio.pause();
    audio.removeAttribute('src');
    audio.load();
};

const markUnavailable = (id: string) => {
    if (state.unavailableIds.includes(id)) {
        return;
    }

    publish({ unavailableIds: [...state.unavailableIds, id] });
};

const playPreview = async (
    queryClient: QueryClient,
    owner: PreviewOwner,
    id: string,
    request: PreviewRequest,
    fellBack = false,
): Promise<void> => {
    const audio = getAudio();

    latestRequest += 1;
    const requestId = latestRequest;

    // Stop whatever plays before the lookup starts, so switching previews does
    // not leave the previous clip running for the length of a round trip (or
    // indefinitely when nothing resolves). Cleared first so a reset that reports
    // an error is not attributed to the clip already playing.
    activePreview = null;
    activeOwner = owner;
    resetElement(audio);
    publish({ activeId: null });

    let source: null | PreviewSource = null;

    try {
        source = await queryClient.fetchQuery({
            queryFn: () => getDiscoveryBridge().getPreview(request),
            queryKey: previewQueryKey(request),
            staleTime: PREVIEW_STALE_TIME_MS,
        });
    } catch (error) {
        logger.warn('Preview lookup failed', { error: String(error) });
    }

    // A later click owns the element now; starting this clip would play the
    // preview the user already moved away from.
    if (latestRequest !== requestId) {
        return;
    }

    if (!source) {
        markUnavailable(id);
        return;
    }

    activePreview = { fellBack, id, owner, provider: source.provider, queryClient, request };

    resetElement(audio);
    audio.src = source.url;
    applyVolume();

    try {
        await audio.play();

        if (latestRequest === requestId) {
            publish({ activeId: id });
        }
    } catch (error) {
        // A reset while play() was pending rejects here as an abort, and the
        // newer preview already decided what plays next.
        if (latestRequest !== requestId) {
            return;
        }

        logger.warn('Preview playback failed', { error: String(error) });
        markUnavailable(id);
    }
};

const handleAudioEnded = () => {
    activePreview = null;
    activeOwner = null;
    publish({ activeId: null });
};

const handleAudioError = () => {
    const preview = activePreview;

    // The first source may fail to decode in this build (the iTunes clip is
    // AAC). Retry the other source once before calling the track preview-less.
    if (preview && preview.provider === 'itunes' && !preview.fellBack) {
        // Recorded before the reset, because a reset that reports another error
        // would otherwise start a second retry.
        activePreview = { ...preview, fellBack: true };
        resetElement(getAudio());
        publish({ activeId: null });
        void playPreview(
            preview.queryClient,
            preview.owner,
            preview.id,
            { ...preview.request, provider: 'deezer' },
            true,
        );

        return;
    }

    if (preview) {
        markUnavailable(preview.id);
    }

    activePreview = null;
    activeOwner = null;
    resetElement(getAudio());
    publish({ activeId: null });
};

const getAudio = () => {
    if (!element) {
        element = document.createElement('audio');
        element.preload = 'none';
        element.addEventListener('ended', handleAudioEnded);
        element.addEventListener('error', handleAudioError);
    }

    return element;
};

const stopPreview = (owner?: PreviewOwner) => {
    if (owner && activeOwner !== owner) {
        return;
    }

    // Also abandons a resolve that has not returned yet, so stopping the current
    // clip cannot be followed by a late clip starting.
    latestRequest += 1;
    activePreview = null;
    activeOwner = null;

    if (element) {
        resetElement(element);
    }

    publish({ activeId: null });
};

interface UsePreviewAudioResult {
    /** The preview currently playing, to compare against the caller's own id. */
    activeId: null | string;
    play: (id: string, request: PreviewRequest) => Promise<void>;
    stop: () => void;
    unavailableIds: string[];
}

/**
 * Plays a third-party clip rather than a library track, so it talks to the
 * preview resolver and its own audio element instead of the player store, the
 * queue, or scrobbling. Nothing autoplays: a clip starts only from `play`.
 */
export const usePreviewAudio = (): UsePreviewAudioResult => {
    const queryClient = useQueryClient();
    const volume = usePlayerVolume();
    const muted = usePlayerMuted();
    const snapshot = useSyncExternalStore(subscribe, getSnapshot);
    const [owner] = useState<PreviewOwner>(() => Symbol('discovery-preview'));

    // The app's level lives in the player store and this element is outside that
    // engine, so it has to be applied here and followed while a clip plays.
    useEffect(() => {
        appMuted = muted;
        appVolume = volume;
        applyVolume();
    }, [muted, volume]);

    useEffect(() => {
        return () => {
            stopPreview(owner);
        };
    }, [owner]);

    const play = useCallback(
        (id: string, request: PreviewRequest) => playPreview(queryClient, owner, id, request),
        [owner, queryClient],
    );

    const stop = useCallback(() => stopPreview(), []);

    return {
        activeId: snapshot.activeId,
        play,
        stop,
        unavailableIds: snapshot.unavailableIds,
    };
};
