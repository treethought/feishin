import { useIsFetching, useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import isElectron from 'is-electron';
import { Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import styles from './discovery-route.module.css';

import { PageHeader } from '/@/renderer/components/page-header/page-header';
import { discoveryQueries } from '/@/renderer/features/discovery/api/discovery-api';
import { discoveryKeys } from '/@/renderer/features/discovery/api/query-keys';
import { DiscoveryAlbumDetail } from '/@/renderer/features/discovery/components/discovery-album-detail';
import { DiscoveryAlbumGrid } from '/@/renderer/features/discovery/components/discovery-album-grid';
import { DiscoveryFeeds } from '/@/renderer/features/discovery/components/discovery-feeds';
import { DiscoverySearchInput } from '/@/renderer/features/discovery/components/discovery-search-input';
import { albumKey, dedupeAlbums } from '/@/renderer/features/discovery/utils/dedupe';
import { AnimatedPage } from '/@/renderer/features/shared/components/animated-page';
import { LibraryHeaderBar } from '/@/renderer/features/shared/components/library-header-bar';
import { PageErrorBoundary } from '/@/renderer/features/shared/components/page-error-boundary';
import { useCurrentServerId } from '/@/renderer/store';
import {
    useDiscoveryEnabled,
    useDiscoverySettings,
    useLastfmApiKey,
} from '/@/renderer/store/settings.store';
import { ActionIcon } from '/@/shared/components/action-icon/action-icon';
import { Center } from '/@/shared/components/center/center';
import { Group } from '/@/shared/components/group/group';
import { Skeleton } from '/@/shared/components/skeleton/skeleton';
import { Spinner } from '/@/shared/components/spinner/spinner';
import { Stack } from '/@/shared/components/stack/stack';
import { Text } from '/@/shared/components/text/text';
import {
    DiscoveryAlbum,
    DiscoveryContext,
    DiscoveryFeed,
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
    const queryClient = useQueryClient();
    const serverId = useCurrentServerId();

    // Both feed groups count as one busy state, so the control spins until the
    // slowest refetch settled.
    const isFeedFetching = useIsFetching({ queryKey: discoveryKeys.feedsScope }) > 0;
    const isPlaylistFeedFetching =
        useIsFetching({ queryKey: discoveryKeys.playlistFeedsScope }) > 0;
    const isRefreshing = isFeedFetching || isPlaylistFeedFetching;

    // Search queries follow the input instead, so a refresh only re-asks the feeds.
    const handleRefresh = () => {
        void queryClient.invalidateQueries({ queryKey: discoveryKeys.feedsScope });
        void queryClient.invalidateQueries({ queryKey: discoveryKeys.playlistFeedsScope });
    };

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

    // Generated playlists are per user, so a provider without a username stays idle.
    const playlistFeedQueries = useQueries({
        queries: feedProviderIds.map((providerId) =>
            discoveryQueries.playlistFeeds(providerId, context),
        ),
    });

    // The catalog providers share no identifiers, so the merged list is matched
    // on names.
    const albums = dedupeAlbums(albumQueries.flatMap((albumQuery) => albumQuery.data ?? []));

    // One cached library sweep answers "do I already own this?" for every feed row.
    // The data may be absent for a while, which the feed render treats as "no filter".
    const libraryAlbumKeysQuery = useQuery(discoveryQueries.libraryAlbumKeys(serverId));
    const libraryAlbumKeys = libraryAlbumKeysQuery.data;

    // Sitewide feeds are the same for everyone, so they stay hidden until the
    // user asks for them. Everything else about the feed render path is untouched.
    const sitewideOrPersonalFeeds = feedQueries
        .flatMap((feedQuery) => feedQuery.data ?? [])
        .filter((feed) => showSitewideFeeds || feed.personal);

    // Playlist sections follow the feeds the user already knows: the new rows are
    // additive rather than a reordering.
    //
    // Owned releases are noise on a discovery page. The filter drops items from the
    // whole row, before a section slices it for "show more", so a filtered section
    // still renders a full row instead of shrinking.
    const dropOwnedAlbums = (feed: DiscoveryFeed): DiscoveryFeed => {
        if (!libraryAlbumKeys) {
            return feed;
        }

        return {
            ...feed,
            items: feed.items.filter(
                (album) =>
                    !libraryAlbumKeys.has(albumKey({ artist: album.artist, title: album.title })),
            ),
        };
    };

    const feeds = [
        ...sitewideOrPersonalFeeds,
        ...playlistFeedQueries.flatMap((feedQuery) => feedQuery.data ?? []),
    ].map(dropOwnedAlbums);

    const isSearchPending = albumQueries.some((albumQuery) => albumQuery.isPending);
    // One provider failing must not hide the other provider's results, so this is
    // true only when nothing came back at all.
    const isSearchError =
        albumQueries.length > 0 && albumQueries.every((albumQuery) => albumQuery.isError);
    const isFeedPending = feedQueries.some((feedQuery) => feedQuery.isPending);
    const isFeedError =
        feedQueries.length > 0 && feedQueries.every((feedQuery) => feedQuery.isError);
    // `isLoading` rather than `isPending`: a query disabled for a missing username
    // reports pending forever and would hold the placeholder up.
    const isPlaylistFeedLoading = playlistFeedQueries.some(
        (playlistFeedQuery) => playlistFeedQuery.isLoading,
    );
    const isPlaylistFeedError =
        playlistFeedQueries.length > 0 &&
        playlistFeedQueries.every((playlistFeedQuery) => playlistFeedQuery.isError);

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
        const hasItems = feeds.some((feed) => feed.items.length > 0);

        // A placeholder stands in for the whole area only while it is still empty,
        // so rows that already arrived are never pulled back off the page.
        if (!hasItems && (isFeedPending || isPlaylistFeedLoading)) {
            return renderPlaceholders();
        }

        if (!hasItems && (isFeedError || isPlaylistFeedError)) {
            return <Text size="sm">{t('page.discovery.feedsFailed')}</Text>;
        }

        if (!hasItems) {
            // In Last.fm mode every feed is personalized, so without a username there
            // is nothing to render; name the reason instead of leaving the area blank.
            if (providerMode === 'lastfm' && !lastfmUsername.trim()) {
                return (
                    <Text isMuted size="sm">
                        {t('page.discovery.feedsLastfmNeedsUsername')}
                    </Text>
                );
            }

            return (
                <Text isMuted size="sm">
                    {t('page.discovery.feedsEmpty')}
                </Text>
            );
        }

        return (
            <Stack gap="lg">
                <DiscoveryFeeds
                    feeds={feeds}
                    onSelect={setSelectedAlbum}
                    selectedId={selectedAlbum?.id}
                />
                {isPlaylistFeedError && (
                    <Text size="sm">{t('page.discovery.playlistsFailed')}</Text>
                )}
            </Stack>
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
                        <ActionIcon
                            aria-label={t('page.discovery.refreshFeeds')}
                            icon="refresh"
                            loading={isRefreshing}
                            onClick={handleRefresh}
                            tooltip={{ label: t('page.discovery.refreshFeeds') }}
                        />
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
