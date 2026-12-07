import { queryOptions } from '@tanstack/react-query';

import { discoveryKeys } from '/@/renderer/features/discovery/api/query-keys';
import {
    DiscoveryContext,
    DiscoveryCredentials,
    DownloadBackendConfig,
    DownloadTask,
    METADATA_PROVIDER_CAPABILITIES,
    MetadataProviderCapabilities,
    MetadataProviderId,
} from '/@/shared/types/discovery-types';

const TERMINAL_STATES: DownloadTask['state'][] = ['cancelled', 'completed', 'errored'];

const POLL_INTERVAL_MS = 2000;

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
    albumDetails: (providerId: MetadataProviderId, albumId: string, context?: DiscoveryContext) =>
        queryOptions({
            // Only a provider with a catalog holds the release behind a release
            // group, so the others are never asked for its metadata.
            enabled: hasCapability(providerId, 'catalog'),
            queryFn: () => getDiscoveryBridge().getAlbumDetails(providerId, albumId, context),
            queryKey: discoveryKeys.albumDetails(providerId, albumId),
        }),
    albumTracks: (providerId: MetadataProviderId, albumId: string, context?: DiscoveryContext) =>
        queryOptions({
            queryFn: () => getDiscoveryBridge().getAlbumTracks(providerId, albumId, context),
            queryKey: discoveryKeys.albumTracks(providerId, albumId),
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
