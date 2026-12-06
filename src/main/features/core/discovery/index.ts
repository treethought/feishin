import { ipcMain } from 'electron';

import { listenbrainzProvider } from './listenbrainz';
import { musicbrainzProvider } from './musicbrainz';
import { resolvePreview } from './preview';
import { createSlskdBackend } from './slskd';

import {
    DownloadBackendConfig,
    DownloadCandidate,
    DownloadQuery,
    DownloadTask,
    EnqueueResult,
    MetadataProvider,
    MetadataProviderId,
    PreviewRequest,
    PreviewSource,
    SearchOpts,
} from '/@/shared/types/discovery-types';

/**
 * Discovery runs in the main process because MusicBrainz requires a real
 * User-Agent and a one-request-per-second client, neither of which a renderer
 * can honour. The renderer reaches it through `window.api.discovery`.
 */
const providers: Record<MetadataProviderId, MetadataProvider> = {
    listenbrainz: listenbrainzProvider,
    musicbrainz: musicbrainzProvider,
};

const providerFor = (providerId: MetadataProviderId): MetadataProvider => {
    const provider = providers[providerId];

    if (!provider) {
        throw new Error(`Unknown metadata provider: ${providerId}`);
    }

    return provider;
};

const backendFor = (config: DownloadBackendConfig) => {
    if (!config?.apiKey || !config?.baseUrl) {
        // The renderer disables the download controls in this state, so reaching
        // here means a caller ignored that; fail loudly instead of guessing a host.
        throw new Error('The download backend is not configured.');
    }

    return createSlskdBackend(config);
};

ipcMain.handle(
    'discovery-search-albums',
    (_event, args: { opts?: SearchOpts; providerId: MetadataProviderId; query: string }) =>
        providerFor(args.providerId).searchAlbums(args.query, args.opts),
);

ipcMain.handle(
    'discovery-search-artists',
    (_event, args: { opts?: SearchOpts; providerId: MetadataProviderId; query: string }) =>
        providerFor(args.providerId).searchArtists(args.query, args.opts),
);

ipcMain.handle(
    'discovery-artist-albums',
    (_event, args: { artistId: string; providerId: MetadataProviderId }) =>
        providerFor(args.providerId).getArtistAlbums(args.artistId),
);

ipcMain.handle(
    'discovery-album-tracks',
    (_event, args: { albumId: string; providerId: MetadataProviderId }) =>
        providerFor(args.providerId).getAlbumTracks(args.albumId),
);

ipcMain.handle('discovery-feeds', (_event, args: { providerId: MetadataProviderId }) =>
    providerFor(args.providerId).getFeeds(),
);

ipcMain.handle(
    'discovery-resolve-preview',
    (_event, args: { request: PreviewRequest }): Promise<null | PreviewSource> =>
        resolvePreview(args.request),
);

ipcMain.handle(
    'discovery-backend-search',
    (_event, args: { config: DownloadBackendConfig; query: DownloadQuery }) =>
        backendFor(args.config).search(args.query),
);

ipcMain.handle(
    'discovery-backend-enqueue',
    (
        _event,
        args: {
            candidate: DownloadCandidate;
            config: DownloadBackendConfig;
            filenames: string[];
        },
    ): Promise<EnqueueResult> => backendFor(args.config).enqueue(args.candidate, args.filenames),
);

ipcMain.handle(
    'discovery-backend-queue',
    (_event, args: { config: DownloadBackendConfig }): Promise<DownloadTask[]> =>
        backendFor(args.config).getQueue(),
);

ipcMain.handle(
    'discovery-backend-cancel',
    (
        _event,
        args: {
            config: DownloadBackendConfig;
            task: Pick<DownloadTask, 'taskId' | 'username'>;
        },
    ) => backendFor(args.config).cancel(args.task),
);

ipcMain.handle(
    'discovery-backend-cancel-search',
    (_event, args: { config: DownloadBackendConfig; searchId: string }) =>
        backendFor(args.config).cancelSearch(args.searchId),
);
