/**
 * Types shared by the discovery feature across main, preload, and renderer.
 *
 * Metadata providers map their wire formats into the normalized `Discovery*`
 * types here, so the UI never depends on a provider's response shape. Adding a
 * provider means adding an id and an implementation, not changing consumers.
 */

/**
 * Providers differ in what they can answer: MusicBrainz has a catalog and can
 * resolve a tracklist, ListenBrainz has discovery feeds and per-user
 * recommendations. The UI reads this table instead of guessing, so a provider is
 * never asked for data it cannot produce.
 */
export type MetadataProviderCapabilities = {
    /** Can answer searchAlbums / searchArtists / getAlbumTracks. */
    catalog: boolean;
    /** Sitewide discovery feeds, no user involved. */
    feeds: boolean;
    /** Per-user recommendations, given a username. */
    personal: boolean;
};

export type MetadataProviderId = 'lastfm' | 'listenbrainz' | 'musicbrainz';

export const METADATA_PROVIDER_CAPABILITIES: Record<
    MetadataProviderId,
    MetadataProviderCapabilities
> = {
    lastfm: { catalog: true, feeds: true, personal: true },
    listenbrainz: { catalog: false, feeds: true, personal: true },
    musicbrainz: { catalog: true, feeds: false, personal: false },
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
    /**
     * The recording that put this album on a feed, so the card can say why it is
     * there and preview that track. A release reached through a release listing
     * rather than a recording has none.
     */
    suggestedTrack?: { durationMs: null | number; title: string };
    title: string;
    year: null | string;
};

/**
 * Release-level metadata that tells two pressings of one album apart: a search
 * result only knows the title, so this comes from the release lookup behind the
 * tracklist. Every list is empty rather than absent when the provider has no
 * value, and a partial date is kept as the provider wrote it.
 */
export type DiscoveryAlbumDetails = {
    catalogNumbers: string[];
    formats: string[];
    genres: string[];
    labels: string[];
    releaseDate: null | string;
};

export type DiscoveryArtist = {
    country: null | string;
    disambiguation: null | string;
    id: string;
    name: string;
    providerId: MetadataProviderId;
    type: null | string;
};

/**
 * Identity a provider needs to answer a personal request. Only usernames are
 * optional here on purpose, except the Last.fm key which stays main-process only
 * and must never be used as a cache key.
 */
export type DiscoveryContext = {
    credentials?: DiscoveryCredentials;
};

export type DiscoveryCredentials = {
    lastfmApiKey?: string;
    lastfmUsername?: string;
    listenbrainzUsername?: string;
};

export type DiscoveryFeed = {
    id: string;
    items: DiscoveryAlbum[];
    /**
     * A personalized feed reflects the configured user's own listening, so it
     * needs a username. A non-personalized feed is the same for everyone.
     */
    personal: boolean;
    title: string;
};

/**
 * Which providers the discovery page asks. `both` merges a MetaBrainz catalog
 * search with a Last.fm one, so the user does not have to pick a provider per
 * query.
 */
export type DiscoveryProviderMode = 'both' | 'lastfm' | 'metabrainz';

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
 * files the user kept, watch the queue, and cancel or drop a transfer. Nothing
 * here touches the filesystem or the music server, so `remove` and
 * `clearCompleted` drop queue records on the backend and never delete files
 * already written to disk.
 */
export type DownloadBackend = {
    cancel: (task: Pick<DownloadTask, 'taskId' | 'username'>) => Promise<void>;
    cancelSearch: (searchId: string) => Promise<void>;
    clearCompleted: () => Promise<void>;
    enqueue: (candidate: DownloadCandidate, filenames: string[]) => Promise<EnqueueResult>;
    getQueue: () => Promise<DownloadTask[]>;
    id: DownloadBackendId;
    remove: (task: Pick<DownloadTask, 'taskId' | 'username'>) => Promise<void>;
    search: (query: DownloadQuery) => Promise<DownloadSearchResult>;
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

/**
 * What a search learned, not only what survived filtering. `responseCount` is
 * how many peers the backend heard from, so empty `candidates` reads two ways:
 * no peers answered (count 0), or peers answered and none had these tracks.
 */
export type DownloadSearchResult = {
    candidates: DownloadCandidate[];
    responseCount: number;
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
 * A provider implements discovery reads. `getAlbumDetail` answers a tracklist and
 * the release metadata together because both come from the same release read;
 * splitting them would cost the caller two catalog requests per album. Providers
 * without a catalog return `null` rather than inventing data. `getRecommendations`
 * returns nothing for providers with no per-user data, which the capability table
 * marks as `personal: false`.
 */
export type MetadataProvider = {
    getAlbumDetail: (
        albumId: string,
        context?: DiscoveryContext,
    ) => Promise<null | { details: DiscoveryAlbumDetails; tracks: DiscoveryTrack[] }>;
    getArtistAlbums: (artistId: string, context?: DiscoveryContext) => Promise<DiscoveryAlbum[]>;
    getFeeds: (context?: DiscoveryContext) => Promise<DiscoveryFeed[]>;
    /**
     * Playlists the provider generates for the configured user, such as the
     * ListenBrainz algorithm patches. Each one is a feed of its own.
     */
    getPlaylistFeeds: (context?: DiscoveryContext) => Promise<DiscoveryFeed[]>;
    getRecommendations: (context?: DiscoveryContext) => Promise<DiscoveryAlbum[]>;
    id: MetadataProviderId;
    searchAlbums: (
        query: string,
        opts?: SearchOpts,
        context?: DiscoveryContext,
    ) => Promise<DiscoveryAlbum[]>;
    searchArtists: (
        query: string,
        opts?: SearchOpts,
        context?: DiscoveryContext,
    ) => Promise<DiscoveryArtist[]>;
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
