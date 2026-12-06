/**
 * Types shared by the discovery feature across main, preload, and renderer.
 *
 * Metadata providers map their wire formats into the normalized `Discovery*`
 * types here, so the UI never depends on a provider's response shape. Adding a
 * provider means adding an id and an implementation, not changing consumers.
 */

/**
 * Providers differ in what they can answer: MusicBrainz has a catalog and can
 * resolve a tracklist, ListenBrainz has discovery feeds. The UI reads this table
 * instead of guessing, so a provider that cannot search is never offered as a
 * search source.
 */
export type MetadataProviderCapabilities = {
    feeds: boolean;
    search: boolean;
};

export type MetadataProviderId = 'listenbrainz' | 'musicbrainz';

export const METADATA_PROVIDER_CAPABILITIES: Record<
    MetadataProviderId,
    MetadataProviderCapabilities
> = {
    listenbrainz: { feeds: true, search: false },
    musicbrainz: { feeds: false, search: true },
};

/**
 * Tracklists are resolved against the catalog provider. Feed items come from
 * ListenBrainz but still carry MusicBrainz release-group ids, so the album's own
 * provider must not be used to look one up.
 */
export const TRACKLIST_PROVIDER_ID: MetadataProviderId = 'musicbrainz';

export type DiscoveryAlbum = {
    artist: string;
    artistId: null | string;
    coverUrl: null | string;
    id: string;
    primaryType: null | string;
    providerId: MetadataProviderId;
    /** Provider page for this release, for diagnostics only. */
    sourceUrl: null | string;
    title: string;
    year: null | string;
};

export type DiscoveryArtist = {
    country: null | string;
    disambiguation: null | string;
    id: string;
    name: string;
    providerId: MetadataProviderId;
    type: null | string;
};

export type DiscoveryFeed = {
    id: string;
    items: DiscoveryAlbum[];
    title: string;
};

export type DiscoveryTrack = {
    artist: null | string;
    discNumber: number;
    durationMs: null | number;
    id: string;
    position: number;
    title: string;
};

/**
 * The download side is deliberately narrow: search for a release, enqueue the
 * files the user kept, watch the queue, and cancel. Nothing here touches the
 * filesystem or the music server.
 */
export type DownloadBackend = {
    cancel: (task: Pick<DownloadTask, 'taskId' | 'username'>) => Promise<void>;
    cancelSearch: (searchId: string) => Promise<void>;
    enqueue: (candidate: DownloadCandidate, filenames: string[]) => Promise<EnqueueResult>;
    getQueue: () => Promise<DownloadTask[]>;
    id: DownloadBackendId;
    search: (query: DownloadQuery) => Promise<DownloadCandidate[]>;
};

export type DownloadBackendConfig = {
    apiKey: string;
    baseUrl: string;
};

export type DownloadBackendId = 'slskd';

/**
 * One peer's folder. `files` are the files that matched the requested tracks,
 * and `directory` is the remote folder they share.
 */
export type DownloadCandidate = {
    files: DownloadCandidateFile[];
    freeUploadSlot: boolean;
    matchedTrackCount: number;
    queueLength: number;
    score: number;
    searchId: string;
    username: string;
};

export type DownloadCandidateFile = {
    bitrate: null | number;
    durationSec: null | number;
    extension: string;
    filename: string;
    isLocked: boolean;
    size: number;
};

/** What the user asked to download, before any peer is chosen. */
export type DownloadQuery = {
    album: string;
    artist: string;
    trackTitles: string[];
};

export type DownloadTask = {
    batchId: null | string;
    bytesTransferred: number;
    error: null | string;
    filename: string;
    percent: number;
    size: number;
    state: DownloadTaskState;
    taskId: string;
    username: string;
};

export type DownloadTaskState = 'cancelled' | 'completed' | 'downloading' | 'errored' | 'queued';

export type EnqueueResult = {
    enqueued: number;
    failed: string[];
    taskIds: string[];
};

/**
 * A provider implements discovery reads. `getAlbumTracks` may only be called on
 * a provider that returns a full tracklist; providers without one return an
 * empty array rather than inventing data.
 */
export type MetadataProvider = {
    getAlbumTracks: (albumId: string) => Promise<DiscoveryTrack[]>;
    getArtistAlbums: (artistId: string) => Promise<DiscoveryAlbum[]>;
    getFeeds: () => Promise<DiscoveryFeed[]>;
    id: MetadataProviderId;
    searchAlbums: (query: string, opts?: SearchOpts) => Promise<DiscoveryAlbum[]>;
    searchArtists: (query: string, opts?: SearchOpts) => Promise<DiscoveryArtist[]>;
};

/**
 * A preview is a clip from a third-party catalog, not from the music server, so
 * it is resolved by name rather than by a library id.
 */
export type PreviewRequest = {
    album?: string;
    artist: string;
    durationMs?: null | number;
    /**
     * Restricts resolution to one source. Used when playback of a resolved clip
     * fails, so the caller can retry the other source instead of giving up.
     */
    provider?: 'deezer' | 'itunes';
    title: string;
};

export type PreviewSource = {
    provider: 'deezer' | 'itunes';
    /** Direct audio URL, playable in an <audio> element. */
    url: string;
};

export type SearchOpts = {
    limit?: number;
};
