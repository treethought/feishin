import clsx from 'clsx';
import { useTranslation } from 'react-i18next';

import styles from './discovery-album-grid.module.css';

import { DiscoveryPreviewButton } from '/@/renderer/features/discovery/components/discovery-preview-button';
import { usePreviewAudio } from '/@/renderer/features/discovery/hooks/use-preview-audio';
import { Badge } from '/@/shared/components/badge/badge';
import { Group } from '/@/shared/components/group/group';
import { Image } from '/@/shared/components/image/image';
import { Text } from '/@/shared/components/text/text';
import { DiscoveryAlbum } from '/@/shared/types/discovery-types';

interface DiscoveryAlbumCardProps {
    album: DiscoveryAlbum;
    isSelected?: boolean;
    onSelect: (album: DiscoveryAlbum) => void;
}

export const DiscoveryAlbumCard = ({
    album,
    isSelected = false,
    onSelect,
}: DiscoveryAlbumCardProps) => {
    const { t } = useTranslation();
    const { activeId, play, stop, unavailableIds } = usePreviewAudio();
    const suggestedTrack = album.suggestedTrack;

    // The same release can reach two rows, so the preview is identified by the
    // album rather than by this card: one clip plays, and both cards reflect it.
    const previewId = `album-${album.providerId}-${album.id}`;

    return (
        <div className={clsx(styles['album-card'], { [styles.selected]: isSelected })}>
            {/* The card holds two controls, so opening the album is one button and
                the preview sits beside its content rather than inside it. */}
            <button className={styles['album-open']} onClick={() => onSelect(album)} type="button">
                <div className={styles.cover}>
                    {/* A null cover or a failing image both fall back to the empty art */}
                    <Image src={album.coverUrl ?? undefined} />
                </div>
                <Text fw={600} overflow="hidden">
                    {album.title}
                </Text>
                <Text isMuted overflow="hidden" size="sm">
                    {album.artist}
                </Text>
                <Group gap="xs">
                    {album.year && (
                        <Text isMuted size="xs">
                            {album.year}
                        </Text>
                    )}
                    {album.primaryType && <Badge size="xs">{album.primaryType}</Badge>}
                </Group>
                {suggestedTrack && (
                    <Text isMuted overflow="hidden" size="xs">
                        {t('page.discovery.suggestedTrack', { title: suggestedTrack.title })}
                    </Text>
                )}
            </button>
            {suggestedTrack && (
                <Group gap="xs" justify="flex-end">
                    <DiscoveryPreviewButton
                        isPlaying={activeId === previewId}
                        isUnavailable={unavailableIds.includes(previewId)}
                        onPlay={() =>
                            play(previewId, {
                                album: album.title,
                                artist: album.artist,
                                durationMs: suggestedTrack.durationMs,
                                title: suggestedTrack.title,
                            })
                        }
                        onStop={stop}
                    />
                </Group>
            )}
        </div>
    );
};

interface DiscoveryAlbumGridProps {
    albums: DiscoveryAlbum[];
    onSelect: (album: DiscoveryAlbum) => void;
    selectedId?: string;
}

export const DiscoveryAlbumGrid = ({ albums, onSelect, selectedId }: DiscoveryAlbumGridProps) => {
    return (
        <div className={styles.grid}>
            {albums.map((album) => (
                <DiscoveryAlbumCard
                    album={album}
                    isSelected={album.id === selectedId}
                    key={`${album.providerId}-${album.id}`}
                    onSelect={onSelect}
                />
            ))}
        </div>
    );
};
