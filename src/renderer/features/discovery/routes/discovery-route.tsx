import { useQuery } from '@tanstack/react-query';
import isElectron from 'is-electron';
import { Suspense, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

import styles from './discovery-route.module.css';

import { PageHeader } from '/@/renderer/components/page-header/page-header';
import { discoveryQueries } from '/@/renderer/features/discovery/api/discovery-api';
import { DiscoveryAlbumDetail } from '/@/renderer/features/discovery/components/discovery-album-detail';
import { DiscoveryAlbumGrid } from '/@/renderer/features/discovery/components/discovery-album-grid';
import { DiscoveryFeeds } from '/@/renderer/features/discovery/components/discovery-feeds';
import { DiscoveryQueue } from '/@/renderer/features/discovery/components/discovery-queue';
import { DiscoverySearchInput } from '/@/renderer/features/discovery/components/discovery-search-input';
import { AnimatedPage } from '/@/renderer/features/shared/components/animated-page';
import { LibraryHeaderBar } from '/@/renderer/features/shared/components/library-header-bar';
import { PageErrorBoundary } from '/@/renderer/features/shared/components/page-error-boundary';
import { useDiscoveryEnabled, useDiscoverySettings } from '/@/renderer/store/settings.store';
import { Center } from '/@/shared/components/center/center';
import { Group } from '/@/shared/components/group/group';
import { Select } from '/@/shared/components/select/select';
import { Skeleton } from '/@/shared/components/skeleton/skeleton';
import { Spinner } from '/@/shared/components/spinner/spinner';
import { Stack } from '/@/shared/components/stack/stack';
import { Text } from '/@/shared/components/text/text';
import {
    DiscoveryAlbum,
    METADATA_PROVIDER_CAPABILITIES,
    MetadataProviderId,
} from '/@/shared/types/discovery-types';

const PLACEHOLDER_COUNT = 3;

const PROVIDER_LABELS: Record<MetadataProviderId, string> = {
    listenbrainz: 'page.discovery.provider.listenbrainz',
    musicbrainz: 'page.discovery.provider.musicbrainz',
};

const PROVIDER_IDS = Object.keys(METADATA_PROVIDER_CAPABILITIES) as MetadataProviderId[];

const SEARCH_PROVIDER_IDS = PROVIDER_IDS.filter(
    (providerId) => METADATA_PROVIDER_CAPABILITIES[providerId].catalog,
);

const FEED_PROVIDER_ID: MetadataProviderId =
    PROVIDER_IDS.find((providerId) => METADATA_PROVIDER_CAPABILITIES[providerId].feeds) ??
    'listenbrainz';

const DiscoveryPage = () => {
    const { t } = useTranslation();
    const { backendApiKey, backendUrl, metadataProvider } = useDiscoverySettings();

    const [query, setQuery] = useState('');
    const [selectedAlbum, setSelectedAlbum] = useState<DiscoveryAlbum | null>(null);
    const [providerOverride, setProviderOverride] = useState<MetadataProviderId | null>(null);

    const searchProviderId =
        providerOverride ??
        (METADATA_PROVIDER_CAPABILITIES[metadataProvider].catalog
            ? metadataProvider
            : SEARCH_PROVIDER_IDS[0]);

    const config = useMemo(
        () => ({ apiKey: backendApiKey, baseUrl: backendUrl }),
        [backendApiKey, backendUrl],
    );

    const albumQuery = useQuery(discoveryQueries.searchAlbums(searchProviderId, query));
    const feedQuery = useQuery(discoveryQueries.feeds(FEED_PROVIDER_ID));

    const isSearching = query.trim().length > 0;

    const renderPlaceholders = () => (
        <Stack gap="xs">
            {Array.from({ length: PLACEHOLDER_COUNT }, (_, index) => (
                <Skeleton height="2rem" key={`discovery-placeholder-${index}`} />
            ))}
        </Stack>
    );

    const renderResults = () => {
        if (albumQuery.isPending) {
            return renderPlaceholders();
        }

        if (albumQuery.isError) {
            return <Text size="sm">{t('page.discovery.searchFailed')}</Text>;
        }

        if (albumQuery.data.length === 0) {
            return (
                <Text isMuted size="sm">
                    {t('page.discovery.noResults')}
                </Text>
            );
        }

        return (
            <DiscoveryAlbumGrid
                albums={albumQuery.data}
                onSelect={setSelectedAlbum}
                selectedId={selectedAlbum?.id}
            />
        );
    };

    const renderFeeds = () => {
        if (feedQuery.isPending) {
            return renderPlaceholders();
        }

        if (feedQuery.isError) {
            return <Text size="sm">{t('page.discovery.feedsFailed')}</Text>;
        }

        const hasItems = feedQuery.data.some((feed) => feed.items.length > 0);
        if (!hasItems) {
            return (
                <Text isMuted size="sm">
                    {t('page.discovery.feedsEmpty')}
                </Text>
            );
        }

        return (
            <DiscoveryFeeds
                feeds={feedQuery.data}
                onSelect={setSelectedAlbum}
                selectedId={selectedAlbum?.id}
            />
        );
    };

    return (
        <AnimatedPage>
            <PageHeader>
                <Group gap="sm" justify="space-between" w="100%" wrap="nowrap">
                    <LibraryHeaderBar>
                        <LibraryHeaderBar.Title>{t('page.discovery.title')}</LibraryHeaderBar.Title>
                    </LibraryHeaderBar>
                    <Group gap="sm" wrap="nowrap">
                        {SEARCH_PROVIDER_IDS.length > 1 && (
                            <Select
                                data={SEARCH_PROVIDER_IDS.map((providerId) => ({
                                    label: t(PROVIDER_LABELS[providerId]),
                                    value: providerId,
                                }))}
                                onChange={(value) =>
                                    setProviderOverride(value as MetadataProviderId | null)
                                }
                                value={searchProviderId}
                            />
                        )}
                        <DiscoverySearchInput onChange={setQuery} />
                    </Group>
                </Group>
            </PageHeader>
            <div className={styles.content}>
                <Stack gap="lg">
                    {selectedAlbum && (
                        <DiscoveryAlbumDetail
                            album={selectedAlbum}
                            // Remount on album change: the download panel keeps
                            // search results and peer selection in local state.
                            key={`${selectedAlbum.providerId}-${selectedAlbum.id}`}
                            onClose={() => setSelectedAlbum(null)}
                        />
                    )}
                    {isSearching ? renderResults() : renderFeeds()}
                    <DiscoveryQueue config={config} />
                </Stack>
            </div>
        </AnimatedPage>
    );
};

const DiscoveryRoute = () => {
    const { t } = useTranslation();
    const isEnabled = useDiscoveryEnabled();

    if (!isElectron()) {
        return (
            <AnimatedPage>
                <Center className={styles.notice}>
                    <Text isMuted>{t('page.discovery.desktopOnly')}</Text>
                </Center>
            </AnimatedPage>
        );
    }

    if (!isEnabled) {
        return (
            <AnimatedPage>
                <Center className={styles.notice}>
                    <Text isMuted>{t('page.discovery.disabled')}</Text>
                </Center>
            </AnimatedPage>
        );
    }

    return <DiscoveryPage />;
};

const DiscoveryRouteWithBoundary = () => {
    return (
        <PageErrorBoundary>
            <Suspense fallback={<Spinner container />}>
                <DiscoveryRoute />
            </Suspense>
        </PageErrorBoundary>
    );
};

export default DiscoveryRouteWithBoundary;
