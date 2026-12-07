import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import styles from './discovery-feeds.module.css';

import { DiscoveryAlbumCard } from '/@/renderer/features/discovery/components/discovery-album-grid';
import { Button } from '/@/shared/components/button/button';
import { Stack } from '/@/shared/components/stack/stack';
import { TextTitle } from '/@/shared/components/text-title/text-title';
import { DiscoveryAlbum, DiscoveryFeed } from '/@/shared/types/discovery-types';

/** One screenful of cards: a longer feed is a click away instead of a long row. */
const VISIBLE_ITEM_COUNT = 12;

interface DiscoveryFeedSectionProps {
    feed: DiscoveryFeed;
    onSelect: (album: DiscoveryAlbum) => void;
    selectedId?: string;
}

const DiscoveryFeedSection = ({ feed, onSelect, selectedId }: DiscoveryFeedSectionProps) => {
    const { t } = useTranslation();
    const [isExpanded, setIsExpanded] = useState(false);

    const hiddenCount = feed.items.length - VISIBLE_ITEM_COUNT;
    const isCollapsible = hiddenCount > 0;
    const items =
        isCollapsible && !isExpanded ? feed.items.slice(0, VISIBLE_ITEM_COUNT) : feed.items;

    return (
        <Stack gap="xs">
            <TextTitle fw={600} order={3}>
                {feed.title}
            </TextTitle>
            <div className={styles.row}>
                {items.map((album) => (
                    <DiscoveryAlbumCard
                        album={album}
                        isSelected={album.id === selectedId}
                        key={`${album.providerId}-${album.id}`}
                        onSelect={onSelect}
                    />
                ))}
            </div>
            {isCollapsible && (
                <Button
                    className={styles['show-more']}
                    onClick={() => setIsExpanded(!isExpanded)}
                    size="compact-sm"
                    variant="subtle"
                >
                    {isExpanded
                        ? t('page.discovery.showLess')
                        : t('page.discovery.showMore', { count: hiddenCount })}
                </Button>
            )}
        </Stack>
    );
};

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
                <DiscoveryFeedSection
                    feed={feed}
                    key={feed.id}
                    onSelect={onSelect}
                    selectedId={selectedId}
                />
            ))}
        </Stack>
    );
};
