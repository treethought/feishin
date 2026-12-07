import { ipcRenderer } from 'electron';

import {
    DiscoveryAlbum,
    DiscoveryAlbumDetails,
    DiscoveryArtist,
    DiscoveryContext,
    DiscoveryFeed,
    DiscoveryTrack,
    DownloadBackendConfig,
    DownloadCandidate,
    DownloadQuery,
    DownloadSearchResult,
    DownloadTask,
    EnqueueResult,
    MetadataProviderId,
    PreviewRequest,
    PreviewSource,
    SearchOpts,
} from '/@/shared/types/discovery-types';

const searchAlbums = (
    providerId: MetadataProviderId,
    query: string,
    opts?: SearchOpts,
    context?: DiscoveryContext,
): Promise<DiscoveryAlbum[]> =>
    ipcRenderer.invoke('discovery-search-albums', { context, opts, providerId, query });

const searchArtists = (
    providerId: MetadataProviderId,
    query: string,
    opts?: SearchOpts,
    context?: DiscoveryContext,
): Promise<DiscoveryArtist[]> =>
    ipcRenderer.invoke('discovery-search-artists', { context, opts, providerId, query });

const getArtistAlbums = (
    providerId: MetadataProviderId,
    artistId: string,
    context?: DiscoveryContext,
): Promise<DiscoveryAlbum[]> =>
    ipcRenderer.invoke('discovery-artist-albums', { artistId, context, providerId });

const getAlbumDetails = (
    providerId: MetadataProviderId,
    albumId: string,
    context?: DiscoveryContext,
): Promise<DiscoveryAlbumDetails | null> =>
    ipcRenderer.invoke('discovery-album-details', { albumId, context, providerId });

const getAlbumTracks = (
    providerId: MetadataProviderId,
    albumId: string,
    context?: DiscoveryContext,
): Promise<DiscoveryTrack[]> =>
    ipcRenderer.invoke('discovery-album-tracks', { albumId, context, providerId });

const getFeeds = (
    providerId: MetadataProviderId,
    context?: DiscoveryContext,
): Promise<DiscoveryFeed[]> => ipcRenderer.invoke('discovery-feeds', { context, providerId });

const getPlaylistFeeds = (
    providerId: MetadataProviderId,
    context?: DiscoveryContext,
): Promise<DiscoveryFeed[]> =>
    ipcRenderer.invoke('discovery-playlist-feeds', { context, providerId });

const getRecommendations = (
    providerId: MetadataProviderId,
    context?: DiscoveryContext,
): Promise<DiscoveryAlbum[]> =>
    ipcRenderer.invoke('discovery-recommendations', { context, providerId });

const getPreview = (request: PreviewRequest): Promise<null | PreviewSource> =>
    ipcRenderer.invoke('discovery-resolve-preview', { request });

const backendSearch = (
    config: DownloadBackendConfig,
    query: DownloadQuery,
): Promise<DownloadSearchResult> =>
    ipcRenderer.invoke('discovery-backend-search', { config, query });

const backendEnqueue = (
    config: DownloadBackendConfig,
    candidate: DownloadCandidate,
    filenames: string[],
): Promise<EnqueueResult> =>
    ipcRenderer.invoke('discovery-backend-enqueue', { candidate, config, filenames });

const backendQueue = (config: DownloadBackendConfig): Promise<DownloadTask[]> =>
    ipcRenderer.invoke('discovery-backend-queue', { config });

const backendCancel = (
    config: DownloadBackendConfig,
    task: Pick<DownloadTask, 'taskId' | 'username'>,
): Promise<void> => ipcRenderer.invoke('discovery-backend-cancel', { config, task });

const backendCancelSearch = (config: DownloadBackendConfig, searchId: string): Promise<void> =>
    ipcRenderer.invoke('discovery-backend-cancel-search', { config, searchId });

const backendClearCompleted = (config: DownloadBackendConfig): Promise<void> =>
    ipcRenderer.invoke('discovery-backend-clear-completed', { config });

const backendRemove = (
    config: DownloadBackendConfig,
    task: Pick<DownloadTask, 'taskId' | 'username'>,
): Promise<void> => ipcRenderer.invoke('discovery-backend-remove', { config, task });

export const discovery = {
    backendCancel,
    backendCancelSearch,
    backendClearCompleted,
    backendEnqueue,
    backendQueue,
    backendRemove,
    backendSearch,
    getAlbumDetails,
    getAlbumTracks,
    getArtistAlbums,
    getFeeds,
    getPlaylistFeeds,
    getPreview,
    getRecommendations,
    searchAlbums,
    searchArtists,
};

export type Discovery = typeof discovery;
