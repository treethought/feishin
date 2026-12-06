import clsx from 'clsx';

import styles from './discovery-album-grid.module.css';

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
    return (
        <button
            className={clsx(styles['album-card'], { [styles.selected]: isSelected })}
            onClick={() => onSelect(album)}
            type="button"
        >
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
        </button>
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
