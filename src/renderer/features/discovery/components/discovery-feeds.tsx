import styles from './discovery-feeds.module.css';

import { DiscoveryAlbumCard } from '/@/renderer/features/discovery/components/discovery-album-grid';
import { Stack } from '/@/shared/components/stack/stack';
import { TextTitle } from '/@/shared/components/text-title/text-title';
import { DiscoveryAlbum, DiscoveryFeed } from '/@/shared/types/discovery-types';

interface DiscoveryFeedsProps {
    feeds: DiscoveryFeed[];
    onSelect: (album: DiscoveryAlbum) => void;
    selectedId?: string;
}

export const DiscoveryFeeds = ({ feeds, onSelect, selectedId }: DiscoveryFeedsProps) => {
    // A feed the provider could not fill should not render an empty row
    const populatedFeeds = feeds.filter((feed) => feed.items.length > 0);

    return (
        <Stack gap="lg">
            {populatedFeeds.map((feed) => (
                <Stack gap="xs" key={feed.id}>
                    <TextTitle fw={600} order={3}>
                        {feed.title}
                    </TextTitle>
                    <div className={styles.row}>
                        {feed.items.map((album) => (
                            <DiscoveryAlbumCard
                                album={album}
                                isSelected={album.id === selectedId}
                                key={`${album.providerId}-${album.id}`}
                                onSelect={onSelect}
                            />
                        ))}
                    </div>
                </Stack>
            ))}
        </Stack>
    );
};
