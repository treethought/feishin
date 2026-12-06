import { queryOptions } from '@tanstack/react-query';

import { discoveryKeys } from '/@/renderer/features/discovery/api/query-keys';
import {
    DownloadBackendConfig,
    DownloadTask,
    METADATA_PROVIDER_CAPABILITIES,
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

const hasCapability = (providerId: MetadataProviderId, capability: 'feeds' | 'search') =>
    METADATA_PROVIDER_CAPABILITIES[providerId][capability];

const isBackendConfigured = (config: DownloadBackendConfig) =>
    Boolean(config.baseUrl && config.apiKey);

export const discoveryQueries = {
    albumTracks: (providerId: MetadataProviderId, albumId: string) =>
        queryOptions({
            queryFn: () => getDiscoveryBridge().getAlbumTracks(providerId, albumId),
            queryKey: discoveryKeys.albumTracks(providerId, albumId),
        }),
    artistAlbums: (providerId: MetadataProviderId, artistId: string) =>
        queryOptions({
            queryFn: () => getDiscoveryBridge().getArtistAlbums(providerId, artistId),
            queryKey: discoveryKeys.artistAlbums(providerId, artistId),
        }),
    artistSearch: (providerId: MetadataProviderId, query: string) =>
        queryOptions({
            enabled: hasCapability(providerId, 'search') && query.trim().length > 0,
            queryFn: () => getDiscoveryBridge().searchArtists(providerId, query),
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
    feeds: (providerId: MetadataProviderId) =>
        queryOptions({
            enabled: hasCapability(providerId, 'feeds'),
            queryFn: () => getDiscoveryBridge().getFeeds(providerId),
            queryKey: discoveryKeys.feeds(providerId),
        }),
    searchAlbums: (providerId: MetadataProviderId, query: string) =>
        queryOptions({
            enabled: hasCapability(providerId, 'search') && query.trim().length > 0,
            queryFn: () => getDiscoveryBridge().searchAlbums(providerId, query),
            queryKey: discoveryKeys.albumSearch(providerId, query),
        }),
    searchArtists: (providerId: MetadataProviderId, query: string) =>
        queryOptions({
            enabled: hasCapability(providerId, 'search') && query.trim().length > 0,
            queryFn: () => getDiscoveryBridge().searchArtists(providerId, query),
            queryKey: discoveryKeys.artistSearch(providerId, query),
        }),
};
