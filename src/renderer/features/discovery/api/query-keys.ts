import {
    DiscoveryContext,
    DownloadBackendConfig,
    DownloadQuery,
    MetadataProviderId,
} from '/@/shared/types/discovery-types';

/**
 * The backend API key must not end up in a cache key, so the fingerprint only
 * records whether a key is configured.
 */
const configFingerprint = (config: DownloadBackendConfig) =>
    `${config.baseUrl}|${config.apiKey ? 'auth' : 'anon'}`;

/**
 * A username is safe to key on; a secret is not. The Last.fm API key is
 * deliberately absent, so it can never leak into a key even if a caller passes
 * one alongside the username.
 */
const identityFingerprint = (context?: DiscoveryContext) =>
    [
        context?.credentials?.listenbrainzUsername?.trim() ?? '',
        context?.credentials?.lastfmUsername?.trim() ?? '',
    ].join('|');

/**
 * Discovery reads are provider and backend calls rather than music server calls,
 * so they have no server id and cannot live in the shared query keys.
 */
export const discoveryKeys = {
    albumDetails: (providerId: MetadataProviderId, albumId: string) =>
        ['discovery', 'album-details', providerId, albumId] as const,
    albumSearch: (providerId: MetadataProviderId, query: string) =>
        ['discovery', 'album-search', providerId, query] as const,
    albumTracks: (providerId: MetadataProviderId, albumId: string) =>
        ['discovery', 'album-tracks', providerId, albumId] as const,
    all: ['discovery'] as const,
    artistAlbums: (providerId: MetadataProviderId, artistId: string) =>
        ['discovery', 'artist-albums', providerId, artistId] as const,
    artistSearch: (providerId: MetadataProviderId, query: string) =>
        ['discovery', 'artist-search', providerId, query] as const,
    backendSearch: (config: DownloadBackendConfig, query: DownloadQuery) =>
        ['discovery', 'backend-search', configFingerprint(config), query] as const,
    downloadQueue: (config: DownloadBackendConfig) =>
        ['discovery', 'backend-queue', configFingerprint(config)] as const,
    feeds: (providerId: MetadataProviderId, context?: DiscoveryContext) =>
        ['discovery', 'feeds', providerId, identityFingerprint(context)] as const,
    /** Prefix over every provider's feeds, so one control can refresh them all. */
    feedsScope: ['discovery', 'feeds'] as const,
    playlistFeeds: (providerId: MetadataProviderId, context?: DiscoveryContext) =>
        ['discovery', 'playlist-feeds', providerId, identityFingerprint(context)] as const,
    /** Prefix over every provider's generated playlists, refreshed alongside the feeds. */
    playlistFeedsScope: ['discovery', 'playlist-feeds'] as const,
    recommendations: (providerId: MetadataProviderId, context?: DiscoveryContext) =>
        ['discovery', 'recommendations', providerId, identityFingerprint(context)] as const,
};
