import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import styles from './discovery-album-detail.module.css';

import {
    discoveryQueries,
    getDiscoveryBridge,
} from '/@/renderer/features/discovery/api/discovery-api';
import { DiscoveryDownloadPanel } from '/@/renderer/features/discovery/components/discovery-download-panel';
import { DiscoveryPreviewButton } from '/@/renderer/features/discovery/components/discovery-preview-button';
import { usePlayerMuted, usePlayerVolume } from '/@/renderer/store';
import { logger } from '/@/renderer/utils/logger';
import { Badge } from '/@/shared/components/badge/badge';
import { Button } from '/@/shared/components/button/button';
import { Divider } from '/@/shared/components/divider/divider';
import { Group } from '/@/shared/components/group/group';
import { Image } from '/@/shared/components/image/image';
import { Paper } from '/@/shared/components/paper/paper';
import { Skeleton } from '/@/shared/components/skeleton/skeleton';
import { Stack } from '/@/shared/components/stack/stack';
import { TextTitle } from '/@/shared/components/text-title/text-title';
import { Text } from '/@/shared/components/text/text';
import {
    DiscoveryAlbum,
    DiscoveryContext,
    DiscoveryTrack,
    METADATA_PROVIDER_CAPABILITIES,
    PreviewRequest,
    PreviewSource,
    TRACKLIST_PROVIDER_ID,
} from '/@/shared/types/discovery-types';

const TRACK_PLACEHOLDER_COUNT = 5;

/**
 * Clip URLs are signed by the provider and can expire, so a cached preview is
 * reused for a day rather than forever.
 */
const PREVIEW_STALE_TIME_MS = 24 * 60 * 60 * 1000;

const formatDuration = (durationMs: null | number) => {
    if (!durationMs) {
        return '--:--';
    }

    const totalSeconds = Math.round(durationMs / 1000);
    const minutes = Math.floor(totalSeconds / 60);
    const seconds = totalSeconds % 60;

    return `${minutes}:${String(seconds).padStart(2, '0')}`;
};

const formatPosition = (track: DiscoveryTrack) =>
    track.discNumber > 1 ? `${track.discNumber}-${track.position}` : String(track.position);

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

interface DiscoveryAlbumDetailProps {
    album: DiscoveryAlbum;
    context: DiscoveryContext;
    onClose: () => void;
}

export const DiscoveryAlbumDetail = ({ album, context, onClose }: DiscoveryAlbumDetailProps) => {
    const { t } = useTranslation();
    const queryClient = useQueryClient();
    // Feed items carry a catalog id from a provider without a catalog, so resolve
    // the tracklist against whichever provider can actually answer for this album.
    const trackProviderId = METADATA_PROVIDER_CAPABILITIES[album.providerId].catalog
        ? album.providerId
        : TRACKLIST_PROVIDER_ID;
    const trackQuery = useQuery(discoveryQueries.albumTracks(trackProviderId, album.id, context));

    const audioRef = useRef<HTMLAudioElement | null>(null);
    const latestRequestRef = useRef(0);
    // Remembers what produced the clip currently loaded, so a decode failure can
    // fall back to the other preview source exactly once.
    const lastPreviewRef = useRef<null | {
        fellBack: boolean;
        provider: 'deezer' | 'itunes';
        request: PreviewRequest;
        trackId: string;
    }>(null);

    const [playingTrackId, setPlayingTrackId] = useState<null | string>(null);
    const [unavailableTrackIds, setUnavailableTrackIds] = useState<string[]>([]);

    const volume = usePlayerVolume();
    const muted = usePlayerMuted();

    // The app's level lives in the player store and this element is outside that
    // engine, so it has to be applied here and followed while a clip plays.
    useEffect(() => {
        const audio = audioRef.current;

        if (!audio) {
            return;
        }

        audio.muted = muted;
        audio.volume = volume / 100;
    }, [muted, volume]);

    const resetAudio = useCallback((audio: HTMLAudioElement) => {
        audio.pause();
        audio.removeAttribute('src');
        audio.load();
    }, []);

    const stopPreview = useCallback(() => {
        const audio = audioRef.current;

        // Also abandons a resolve that has not returned yet, so stopping the
        // current clip cannot be followed by a late clip starting.
        latestRequestRef.current += 1;

        if (audio) {
            resetAudio(audio);
        }

        setPlayingTrackId(null);
    }, [resetAudio]);

    const markUnavailable = useCallback((trackId: string) => {
        setUnavailableTrackIds((trackIds) =>
            trackIds.includes(trackId) ? trackIds : [...trackIds, trackId],
        );
    }, []);

    const playPreview = useCallback(
        async (request: PreviewRequest, trackId: string, fellBack = false) => {
            const audio = audioRef.current;

            if (!audio) {
                return;
            }

            latestRequestRef.current += 1;
            const requestId = latestRequestRef.current;

            // Stop whatever is playing before the lookup starts, so switching rows
            // does not leave the previous clip running for the length of a network
            // round trip (or indefinitely when nothing resolves).
            resetAudio(audio);
            lastPreviewRef.current = null;
            setPlayingTrackId(null);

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

            // A later click owns the element now; starting this clip would play
            // the row the user already moved away from.
            if (latestRequestRef.current !== requestId) {
                return;
            }

            if (!source) {
                markUnavailable(trackId);
                return;
            }

            lastPreviewRef.current = {
                fellBack,
                provider: source.provider,
                request,
                trackId,
            };

            resetAudio(audio);
            audio.src = source.url;
            audio.muted = muted;
            audio.volume = volume / 100;

            try {
                await audio.play();
                setPlayingTrackId(trackId);
            } catch (error) {
                logger.warn('Preview playback failed', { error: String(error) });
                markUnavailable(trackId);
            }
        },
        [markUnavailable, muted, queryClient, resetAudio, volume],
    );

    const handleAudioEnded = useCallback(() => {
        setPlayingTrackId(null);
    }, []);

    const handleAudioError = useCallback(() => {
        const audio = audioRef.current;
        const last = lastPreviewRef.current;

        // The first source may fail to decode in this build (the iTunes clip is
        // AAC). Retry the other source once before calling the track preview-less.
        if (last && last.provider === 'itunes' && !last.fellBack) {
            if (audio) {
                resetAudio(audio);
            }

            setPlayingTrackId(null);
            lastPreviewRef.current = { ...last, fellBack: true };
            void playPreview({ ...last.request, provider: 'deezer' }, last.trackId, true);
            return;
        }

        if (playingTrackId) {
            markUnavailable(playingTrackId);
        }

        if (audio) {
            resetAudio(audio);
        }

        setPlayingTrackId(null);
    }, [markUnavailable, playPreview, playingTrackId, resetAudio]);

    useEffect(() => {
        const audio = audioRef.current;

        return () => {
            // Abandon any in-flight resolve too: the captured element is detached,
            // but a detached audio element can still be started.
            latestRequestRef.current += 1;
            lastPreviewRef.current = null;

            if (audio) {
                resetAudio(audio);
            }
        };
    }, [resetAudio]);

    const renderTracks = () => {
        if (trackQuery.isPending) {
            return (
                <Stack gap="xs">
                    {Array.from({ length: TRACK_PLACEHOLDER_COUNT }, (_, index) => (
                        <Skeleton height="1rem" key={`track-skeleton-${index}`} />
                    ))}
                </Stack>
            );
        }

        if (trackQuery.isError) {
            return <Text size="sm">{t('page.discovery.tracklistFailed')}</Text>;
        }

        if (trackQuery.data.length === 0) {
            return (
                <Text isMuted size="sm">
                    {t('page.discovery.tracklistEmpty')}
                </Text>
            );
        }

        return (
            <Stack gap="xs">
                {trackQuery.data.map((track) => (
                    <Group gap="sm" key={track.id} wrap="nowrap">
                        <Text className={styles.position} isMuted size="xs">
                            {formatPosition(track)}
                        </Text>
                        <DiscoveryPreviewButton
                            album={album}
                            isPlaying={playingTrackId === track.id}
                            isUnavailable={unavailableTrackIds.includes(track.id)}
                            onPlay={playPreview}
                            onStop={stopPreview}
                            track={track}
                        />
                        <Text className={styles['track-title']} overflow="hidden" size="sm">
                            {track.title}
                        </Text>
                        <Text isMuted size="xs">
                            {formatDuration(track.durationMs)}
                        </Text>
                    </Group>
                ))}
            </Stack>
        );
    };

    return (
        <Paper className={styles.detail}>
            {/* Previews stay out of the player: this element is private to the
                detail view and is only driven by the track row buttons. */}
            <audio
                onEnded={handleAudioEnded}
                onError={handleAudioError}
                preload="none"
                ref={audioRef}
            />

            <Group align="flex-start" gap="lg" wrap="nowrap">
                <div className={styles.cover}>
                    <Image src={album.coverUrl ?? undefined} />
                </div>
                <Stack gap="xs">
                    <TextTitle fw={700} order={2}>
                        {album.title}
                    </TextTitle>
                    <Text>{album.artist}</Text>
                    <Group gap="xs">
                        {album.year && (
                            <Text isMuted size="sm">
                                {album.year}
                            </Text>
                        )}
                        {album.primaryType && <Badge size="xs">{album.primaryType}</Badge>}
                    </Group>
                    <Button onClick={onClose} size="compact-sm" variant="subtle">
                        {t('page.discovery.close')}
                    </Button>
                </Stack>
            </Group>

            <Divider />

            <Stack gap="xs">
                <Text fw={600}>{t('page.discovery.tracklist')}</Text>
                {renderTracks()}
            </Stack>

            <Divider />

            <DiscoveryDownloadPanel album={album} tracks={trackQuery.data ?? []} />
        </Paper>
    );
};
