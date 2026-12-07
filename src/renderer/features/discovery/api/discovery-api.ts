import { queryOptions } from '@tanstack/react-query';

import { albumQueries } from '/@/renderer/features/albums/api/album-api';
import { discoveryKeys } from '/@/renderer/features/discovery/api/query-keys';
import { albumKey } from '/@/renderer/features/discovery/utils/dedupe';
import { logger } from '/@/renderer/utils/logger';
import {
    DiscoveryContext,
    DiscoveryCredentials,
    DownloadBackendConfig,
    DownloadTask,
    METADATA_PROVIDER_CAPABILITIES,
    MetadataProviderCapabilities,
    MetadataProviderId,
} from '/@/shared/types/discovery-types';
import { AlbumListQuery, AlbumListSort, SortOrder } from '/@/shared/types/domain-types';

const TERMINAL_STATES: DownloadTask['state'][] = ['cancelled', 'completed', 'errored'];

const POLL_INTERVAL_MS = 2000;

/** Large pages keep the library sweep to a handful of requests. */
const LIBRARY_ALBUM_PAGE_SIZE = 500;

/**
 * Hard stop for the library sweep. A library above the cap keeps the albums the
 * name sort lists first, so owned releases further down that order still appear in
 * the feeds: the filter degrades instead of turning one page render into an
 * unbounded number of requests.
 */
const LIBRARY_ALBUM_KEY_CAP = 5000;

/** Reading every album is expensive, so the set survives navigation but not a long session. */
const LIBRARY_ALBUM_KEY_STALE_TIME_MS = 1000 * 60 * 5;
const LIBRARY_ALBUM_KEY_GC_TIME_MS = 1000 * 60 * 10;

/**
 * The bridge only exists in Electron, and every call here goes through it, so a
 * web build fails loudly on a query instead of touching `window.api` directly.
 */
export const isTerminalTaskState = (state: DownloadTask['state']) =>
    TERMINAL_STATES.includes(state);

export const getDiscoveryBridge = () => {
    const discovery = window.api?.discovery;
    if (!discovery) {
        throw new Error('Discovery requires the desktop app');
    }

    return discovery;
};

const hasCapability = (
    providerId: MetadataProviderId,
    capability: keyof MetadataProviderCapabilities,
) => METADATA_PROVIDER_CAPABILITIES[providerId][capability];

/**
 * Each personal provider reads one username out of the context. Providers
 * without the personal capability are never asked, so they need no entry.
 */
const PERSONAL_USERNAME_CREDENTIALS: Partial<
    Record<MetadataProviderId, keyof DiscoveryCredentials>
> = {
    lastfm: 'lastfmUsername',
    listenbrainz: 'listenbrainzUsername',
};

const hasPersonalIdentity = (providerId: MetadataProviderId, context?: DiscoveryContext) => {
    const credential = PERSONAL_USERNAME_CREDENTIALS[providerId];

    return Boolean(credential && context?.credentials?.[credential]?.trim());
};

const isBackendConfigured = (config: DownloadBackendConfig) =>
    Boolean(config.baseUrl && config.apiKey);

export const discoveryQueries = {
    albumDetail: (providerId: MetadataProviderId, albumId: string, context?: DiscoveryContext) =>
        queryOptions({
            // Only a provider with a catalog holds the release behind a release
            // group, so the others are never asked for its metadata or tracklist.
            enabled: hasCapability(providerId, 'catalog'),
            queryFn: () => getDiscoveryBridge().getAlbumDetail(providerId, albumId, context),
            queryKey: discoveryKeys.albumDetail(providerId, albumId),
        }),
    artistAlbums: (providerId: MetadataProviderId, artistId: string, context?: DiscoveryContext) =>
        queryOptions({
            queryFn: () => getDiscoveryBridge().getArtistAlbums(providerId, artistId, context),
            queryKey: discoveryKeys.artistAlbums(providerId, artistId),
        }),
    artistSearch: (providerId: MetadataProviderId, query: string, context?: DiscoveryContext) =>
        queryOptions({
            enabled: hasCapability(providerId, 'catalog') && query.trim().length > 0,
            queryFn: () =>
                getDiscoveryBridge().searchArtists(providerId, query, undefined, context),
            queryKey: discoveryKeys.artistSearch(providerId, query),
        }),
    downloadQueue: (config: DownloadBackendConfig) =>
        queryOptions({
            enabled: isBackendConfigured(config),
            queryFn: () => getDiscoveryBridge().backendQueue(config),
            queryKey: discoveryKeys.downloadQueue(config),
            refetchInterval: (query) => {
                const tasks = query.state.data;
                if (!tasks) {
                    return false;
                }

                const isBusy = tasks.some((task) => !isTerminalTaskState(task.state));

                return isBusy ? POLL_INTERVAL_MS : false;
            },
        }),
    feeds: (providerId: MetadataProviderId, context?: DiscoveryContext) =>
        queryOptions({
            enabled: hasCapability(providerId, 'feeds'),
            queryFn: () => getDiscoveryBridge().getFeeds(providerId, context),
            queryKey: discoveryKeys.feeds(providerId, context),
        }),
    libraryAlbumKeys: (serverId?: string) =>
        queryOptions({
            // No server means no library to compare against, so the sweep stays idle
            // rather than asking a server that is not there.
            enabled: Boolean(serverId),
            gcTime: LIBRARY_ALBUM_KEY_GC_TIME_MS,
            queryFn: async ({ client, signal }) => {
                const keys = new Set<string>();

                if (!serverId) {
                    return keys;
                }

                // A page that fails leaves the set empty on purpose: the feeds then
                // render unfiltered instead of failing the discovery page.
                try {
                    for (
                        let startIndex = 0;
                        startIndex < LIBRARY_ALBUM_KEY_CAP;
                        startIndex += LIBRARY_ALBUM_PAGE_SIZE
                    ) {
                        const query: AlbumListQuery = {
                            limit: LIBRARY_ALBUM_PAGE_SIZE,
                            sortBy: AlbumListSort.NAME,
                            sortOrder: SortOrder.ASC,
                            startIndex,
                        };

                        const page = await client.fetchQuery(
                            albumQueries.list({ query, serverId }),
                        );

                        for (const album of page.items) {
                            keys.add(
                                albumKey({ artist: album.albumArtistName, title: album.name }),
                            );
                        }

                        const isExhausted =
                            page.items.length < LIBRARY_ALBUM_PAGE_SIZE ||
                            (page.totalRecordCount !== null &&
                                startIndex + page.items.length >= page.totalRecordCount);

                        if (isExhausted || signal.aborted) {
                            break;
                        }
                    }
                } catch (error) {
                    logger.warn('Could not read the library album list for discovery', { error });

                    return new Set<string>();
                }

                return keys;
            },
            queryKey: discoveryKeys.libraryAlbumKeys(serverId),
            staleTime: LIBRARY_ALBUM_KEY_STALE_TIME_MS,
        }),
    playlistFeeds: (providerId: MetadataProviderId, context?: DiscoveryContext) =>
        queryOptions({
            // Generated playlists are per user, so a username is required.
            enabled:
                hasCapability(providerId, 'personal') && hasPersonalIdentity(providerId, context),
            queryFn: () => getDiscoveryBridge().getPlaylistFeeds(providerId, context),
            queryKey: discoveryKeys.playlistFeeds(providerId, context),
        }),
    recommendations: (providerId: MetadataProviderId, context?: DiscoveryContext) =>
        queryOptions({
            // Without a username there is nothing personal to fetch, and a
            // provider without the capability is never asked.
            enabled:
                hasCapability(providerId, 'personal') && hasPersonalIdentity(providerId, context),
            queryFn: () => getDiscoveryBridge().getRecommendations(providerId, context),
            queryKey: discoveryKeys.recommendations(providerId, context),
        }),
    searchAlbums: (providerId: MetadataProviderId, query: string, context?: DiscoveryContext) =>
        queryOptions({
            enabled: hasCapability(providerId, 'catalog') && query.trim().length > 0,
            queryFn: () => getDiscoveryBridge().searchAlbums(providerId, query, undefined, context),
            queryKey: discoveryKeys.albumSearch(providerId, query),
        }),
    searchArtists: (providerId: MetadataProviderId, query: string, context?: DiscoveryContext) =>
        queryOptions({
            enabled: hasCapability(providerId, 'catalog') && query.trim().length > 0,
            queryFn: () =>
                getDiscoveryBridge().searchArtists(providerId, query, undefined, context),
            queryKey: discoveryKeys.artistSearch(providerId, query),
        }),
};
