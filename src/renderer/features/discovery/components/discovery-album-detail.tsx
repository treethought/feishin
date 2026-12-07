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
    // The release behind a release group carries its tracklist, label, catalog
    // number, genres and format, so one read serves both the tracklist and the
    // metadata rows instead of paying for that release twice.
    const albumDetailQuery = useQuery(
        discoveryQueries.albumDetail(trackProviderId, album.id, context),
    );

    const details = albumDetailQuery.data?.details ?? null;
    const tracks = albumDetailQuery.data?.tracks ?? [];

    const { activeId, play, stop, unavailableIds } = usePreviewAudio();

    const toPreviewRequest = (track: DiscoveryTrack): PreviewRequest => ({
        album: album.title,
        artist: track.artist ?? album.artist,
        durationMs: track.durationMs,
        title: track.title,
    });

    /**
     * A row with no value renders nothing at all: MusicBrainz has no genres for
     * many older releases and no label for many digital-only ones, so an empty
     * labelled row would be the common case rather than the exception.
     */
    const renderMetaRow = (label: string, value: null | string) =>
        value ? (
            <Group align="baseline" gap="xs" wrap="wrap">
                <Text className={styles['meta-label']} isMuted size="xs">
                    {label}
                </Text>
                <Text size="sm">{value}</Text>
            </Group>
        ) : null;

    const renderAlbumDetails = () => {
        const catalogNumbers = details?.catalogNumbers ?? [];
        const formats = details?.formats ?? [];
        const genres = details?.genres ?? [];
        const labels = details?.labels ?? [];

        // A catalog number is what identifies the pressing, so it follows the
        // label it belongs to when there is one.
        const labelValue = [
            labels.join(', '),
            catalogNumbers.length ? `(${catalogNumbers.join(', ')})` : '',
        ]
            .filter(Boolean)
            .join(' ');

        const hasDetails =
            Boolean(details?.releaseDate) ||
            labelValue.length > 0 ||
            genres.length > 0 ||
            formats.length > 0;

        // Nothing known about this release means no metadata block at all.
        if (!hasDetails) {
            return null;
        }

        return (
            <Stack gap="xs">
                {renderMetaRow(t('page.discovery.releaseDate'), details?.releaseDate ?? null)}
                {renderMetaRow(t('page.discovery.label'), labelValue)}
                {genres.length > 0 && (
                    <Group align="baseline" gap="xs" wrap="wrap">
                        <Text className={styles['meta-label']} isMuted size="xs">
                            {t('page.discovery.genres')}
                        </Text>
                        <Group gap="xs" wrap="wrap">
                            {genres.map((genre) => (
                                <Badge key={genre} size="xs">
                                    {genre}
                                </Badge>
                            ))}
                        </Group>
                    </Group>
                )}
                {renderMetaRow(t('page.discovery.format'), formats.join(', '))}
            </Stack>
        );
    };

    const renderTracks = () => {
        if (albumDetailQuery.isPending) {
            return (
                <Stack gap="xs">
                    {Array.from({ length: TRACK_PLACEHOLDER_COUNT }, (_, index) => (
                        <Skeleton height="1rem" key={`track-skeleton-${index}`} />
                    ))}
                </Stack>
            );
        }

        if (albumDetailQuery.isError) {
            return <Text size="sm">{t('page.discovery.tracklistFailed')}</Text>;
        }

        if (tracks.length === 0) {
            return (
                <Text isMuted size="sm">
                    {t('page.discovery.tracklistEmpty')}
                </Text>
            );
        }

        return (
            <Stack gap="xs">
                {tracks.map((track) => (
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
                    {renderAlbumDetails()}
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

            <DiscoveryDownloadPanel album={album} tracks={tracks} />
        </Paper>
    );
};
