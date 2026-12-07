import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';

import styles from './discovery-album-detail.module.css';

import { discoveryQueries } from '/@/renderer/features/discovery/api/discovery-api';
import { DiscoveryDownloadPanel } from '/@/renderer/features/discovery/components/discovery-download-panel';
import { DiscoveryPreviewButton } from '/@/renderer/features/discovery/components/discovery-preview-button';
import { usePreviewAudio } from '/@/renderer/features/discovery/hooks/use-preview-audio';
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
    TRACKLIST_PROVIDER_ID,
} from '/@/shared/types/discovery-types';

const TRACK_PLACEHOLDER_COUNT = 5;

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

interface DiscoveryAlbumDetailProps {
    album: DiscoveryAlbum;
    context: DiscoveryContext;
    onClose: () => void;
}

export const DiscoveryAlbumDetail = ({ album, context, onClose }: DiscoveryAlbumDetailProps) => {
    const { t } = useTranslation();
    // Feed items carry a catalog id from a provider without a catalog, so resolve
    // the tracklist against whichever provider can actually answer for this album.
    const trackProviderId = METADATA_PROVIDER_CAPABILITIES[album.providerId].catalog
        ? album.providerId
        : TRACKLIST_PROVIDER_ID;
    const trackQuery = useQuery(discoveryQueries.albumTracks(trackProviderId, album.id, context));

    const { activeId, play, stop, unavailableIds } = usePreviewAudio();

    const toPreviewRequest = (track: DiscoveryTrack): PreviewRequest => ({
        album: album.title,
        artist: track.artist ?? album.artist,
        durationMs: track.durationMs,
        title: track.title,
    });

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
                            isPlaying={activeId === track.id}
                            isUnavailable={unavailableIds.includes(track.id)}
                            onPlay={() => play(track.id, toPreviewRequest(track))}
                            onStop={stop}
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
