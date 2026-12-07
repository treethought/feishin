import { useQueries } from '@tanstack/react-query';
import isElectron from 'is-electron';
import { Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import styles from './discovery-route.module.css';

import { PageHeader } from '/@/renderer/components/page-header/page-header';
import { discoveryQueries } from '/@/renderer/features/discovery/api/discovery-api';
import { DiscoveryAlbumDetail } from '/@/renderer/features/discovery/components/discovery-album-detail';
import { DiscoveryAlbumGrid } from '/@/renderer/features/discovery/components/discovery-album-grid';
import { DiscoveryFeeds } from '/@/renderer/features/discovery/components/discovery-feeds';
import { DiscoverySearchInput } from '/@/renderer/features/discovery/components/discovery-search-input';
import { dedupeAlbums } from '/@/renderer/features/discovery/utils/dedupe';
import { AnimatedPage } from '/@/renderer/features/shared/components/animated-page';
import { LibraryHeaderBar } from '/@/renderer/features/shared/components/library-header-bar';
import { PageErrorBoundary } from '/@/renderer/features/shared/components/page-error-boundary';
import {
    useDiscoveryEnabled,
    useDiscoverySettings,
    useLastfmApiKey,
} from '/@/renderer/store/settings.store';
import { Center } from '/@/shared/components/center/center';
import { Group } from '/@/shared/components/group/group';
import { Skeleton } from '/@/shared/components/skeleton/skeleton';
import { Spinner } from '/@/shared/components/spinner/spinner';
import { Stack } from '/@/shared/components/stack/stack';
import { Text } from '/@/shared/components/text/text';
import {
    DiscoveryAlbum,
    DiscoveryContext,
    DiscoveryProviderMode,
    METADATA_PROVIDER_CAPABILITIES,
    MetadataProviderId,
} from '/@/shared/types/discovery-types';

const PLACEHOLDER_COUNT = 3;

/**
 * Which providers each mode asks. The lists are filtered through the capability
 * table before any query runs, so a provider is never asked for something it
 * cannot answer.
 */
const MODE_PROVIDER_IDS: Record<
    DiscoveryProviderMode,
    { feeds: MetadataProviderId[]; search: MetadataProviderId[] }
> = {
    both: { feeds: ['listenbrainz', 'lastfm'], search: ['musicbrainz', 'lastfm'] },
    lastfm: { feeds: ['lastfm'], search: ['lastfm'] },
    metabrainz: { feeds: ['listenbrainz'], search: ['musicbrainz'] },
};

const searchProvidersFor = (mode: DiscoveryProviderMode): MetadataProviderId[] =>
    MODE_PROVIDER_IDS[mode].search.filter(
        (providerId) => METADATA_PROVIDER_CAPABILITIES[providerId].catalog,
    );

const feedProvidersFor = (mode: DiscoveryProviderMode): MetadataProviderId[] =>
    MODE_PROVIDER_IDS[mode].feeds.filter(
        (providerId) => METADATA_PROVIDER_CAPABILITIES[providerId].feeds,
    );

const DiscoveryPage = () => {
    const { t } = useTranslation();
    const { lastfmUsername, listenbrainzUsername, providerMode, showSitewideFeeds } =
        useDiscoverySettings();
    const lastfmApiKey = useLastfmApiKey();

    const [query, setQuery] = useState('');
    const [selectedAlbum, setSelectedAlbum] = useState<DiscoveryAlbum | null>(null);
    const contentRef = useRef<HTMLDivElement | null>(null);

    // The detail renders above the results, so selecting a card further down would
    // mount it off-screen and read as a click that did nothing.
    useEffect(() => {
        if (selectedAlbum) {
            contentRef.current?.scrollTo({ behavior: 'smooth', top: 0 });
        }
    }, [selectedAlbum]);

    const context = useMemo<DiscoveryContext>(
        () => ({ credentials: { lastfmApiKey, lastfmUsername, listenbrainzUsername } }),
        [lastfmApiKey, lastfmUsername, listenbrainzUsername],
    );

    const searchProviderIds = useMemo(() => searchProvidersFor(providerMode), [providerMode]);
    const feedProviderIds = useMemo(() => feedProvidersFor(providerMode), [providerMode]);

    // One query per provider: hooks cannot be called in a loop, and the list
    // length changes with the mode.
    const albumQueries = useQueries({
        queries: searchProviderIds.map((providerId) =>
            discoveryQueries.searchAlbums(providerId, query, context),
        ),
    });

    const feedQueries = useQueries({
        queries: feedProviderIds.map((providerId) => discoveryQueries.feeds(providerId, context)),
    });

    // The catalog providers share no identifiers, so the merged list is matched
    // on names.
    const albums = dedupeAlbums(albumQueries.flatMap((albumQuery) => albumQuery.data ?? []));

    // Sitewide feeds are the same for everyone, so they stay hidden until the
    // user asks for them. Everything else about the feed render path is untouched.
    const feeds = feedQueries
        .flatMap((feedQuery) => feedQuery.data ?? [])
        .filter((feed) => showSitewideFeeds || feed.personal);

    const isSearchPending = albumQueries.some((albumQuery) => albumQuery.isPending);
    // One provider failing must not hide the other provider's results, so this is
    // true only when nothing came back at all.
    const isSearchError =
        albumQueries.length > 0 && albumQueries.every((albumQuery) => albumQuery.isError);
    const isFeedPending = feedQueries.some((feedQuery) => feedQuery.isPending);
    const isFeedError =
        feedQueries.length > 0 && feedQueries.every((feedQuery) => feedQuery.isError);

    const isSearching = query.trim().length > 0;

    const renderPlaceholders = () => (
        <Stack gap="xs">
            {Array.from({ length: PLACEHOLDER_COUNT }, (_, index) => (
                <Skeleton height="2rem" key={`discovery-placeholder-${index}`} />
            ))}
        </Stack>
    );

    const renderResults = () => {
        if (isSearchPending) {
            return renderPlaceholders();
        }

        // One provider failing must not hide the other provider's results.
        if (isSearchError) {
            return <Text size="sm">{t('page.discovery.searchFailed')}</Text>;
        }

        if (albums.length === 0) {
            return (
                <Text isMuted size="sm">
                    {t('page.discovery.noResults')}
                </Text>
            );
        }

        return (
            <DiscoveryAlbumGrid
                albums={albums}
                onSelect={setSelectedAlbum}
                selectedId={selectedAlbum?.id}
            />
        );
    };

    const renderFeeds = () => {
        if (isFeedPending) {
            return renderPlaceholders();
        }

        if (isFeedError) {
            return <Text size="sm">{t('page.discovery.feedsFailed')}</Text>;
        }

        const hasItems = feeds.some((feed) => feed.items.length > 0);
        if (!hasItems) {
            return (
                <Text isMuted size="sm">
                    {t('page.discovery.feedsEmpty')}
                </Text>
            );
        }

        return (
            <DiscoveryFeeds
                feeds={feeds}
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
                        <DiscoverySearchInput onChange={setQuery} />
                    </Group>
                </Group>
            </PageHeader>
            <div className={styles.content} ref={contentRef}>
                <Stack gap="lg">
                    {selectedAlbum && (
                        <DiscoveryAlbumDetail
                            album={selectedAlbum}
                            context={context}
                            // Remount on album change: the download panel keeps
                            // search results and peer selection in local state.
                            key={`${selectedAlbum.providerId}-${selectedAlbum.id}`}
                            onClose={() => setSelectedAlbum(null)}
                        />
                    )}
                    {isSearching ? renderResults() : renderFeeds()}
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
