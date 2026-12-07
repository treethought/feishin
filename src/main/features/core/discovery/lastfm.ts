import axios from 'axios';

import log from '/@/main/logger';
import {
    DiscoveryAlbum,
    DiscoveryAlbumDetails,
    DiscoveryArtist,
    DiscoveryContext,
    DiscoveryFeed,
    DiscoveryTrack,
    MetadataProvider,
    SearchOpts,
} from '/@/shared/types/discovery-types';

const BASE_URL = 'https://ws.audioscrobbler.com/2.0/';

const REQUEST_TIMEOUT_MS = 8000;

const DEFAULT_SEARCH_LIMIT = 30;

const ARTIST_ALBUM_LIMIT = 50;

const FEED_LIMIT = 20;

const USER_TOP_ALBUM_FEED_ID = 'lastfm-top-albums';

const USER_TOP_ALBUM_FEED_TITLE = 'Your top albums';

const TAG_FEED_ID = 'lastfm-tag-rock';

const TAG_FEED_TITLE = 'Popular in rock';

const TAG_FEED_TAG = 'rock';

/**
 * Last.fm accepts a rolling period instead of a date range. Three months keeps
 * the feeds moving without turning into a single week of the same records.
 */
const USER_PERIOD = '3month';

const TOP_ARTIST_LIMIT = 3;

const RECOMMENDATION_ALBUM_LIMIT = 3;

const RECOMMENDATION_LIMIT = 20;

/**
 * Last.fm serves several `image` entries per album, one per size. Anything
 * smaller than these is a thumbnail that looks broken in an album card.
 */
const IMAGE_SIZES = ['extralarge', 'large'];

const ALBUM_PAGE_BASE = 'https://www.last.fm/music/';

/**
 * Synthetic ids join the two halves with `::` because neither an artist name nor
 * an album title can contain an encoded `:` pair after `encodeURIComponent`.
 */
const SYNTHETIC_ID_SEPARATOR = '::';

/**
 * MusicBrainz mints ids as UUIDs, so an id of that shape is looked up as an
 * mbid instead of as one of the synthetic artist::title ids.
 */
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type LastfmAlbum = {
    artist?: string | { name?: string };
    image?: LastfmImage[];
    mbid?: string;
    name?: string;
};

type LastfmAlbumInfo = {
    album?: {
        artist?: string;
        tracks?: { track?: LastfmTrack | LastfmTrack[] };
    };
};

type LastfmArtist = {
    mbid?: string;
    name?: string;
};

type LastfmImage = {
    '#text'?: string;
    size?: string;
};

type LastfmParams = Record<string, number | string>;

type LastfmTopAlbums = {
    topalbums?: { album?: LastfmAlbum | LastfmAlbum[] };
};

type LastfmTopArtists = {
    topartists?: { artist?: LastfmArtist | LastfmArtist[] };
};

type LastfmTrack = {
    '@attr'?: { rank?: number | string };
    duration?: number | string;
    mbid?: string;
    name?: string;
};

const requestJson = async <T>(
    method: string,
    params: LastfmParams,
    apiKey: string,
): Promise<null | T> => {
    const response = await axios.get<T>(BASE_URL, {
        params: { ...params, api_key: apiKey, format: 'json', method },
        timeout: REQUEST_TIMEOUT_MS,
    });

    return response.data ?? null;
};

/**
 * An unconfigured key is a normal state, so callers return the empty result
 * without logging a failure. The key itself is never logged.
 */
const apiKeyFor = (context?: DiscoveryContext): null | string =>
    context?.credentials?.lastfmApiKey?.trim() || null;

/**
 * Last.fm collapses single-item lists into a bare object.
 */
const toArray = <T>(value: T | T[] | undefined): T[] => {
    if (!value) {
        return [];
    }

    return Array.isArray(value) ? value : [value];
};

const toCoverUrl = (images?: LastfmImage[]): null | string => {
    for (const size of IMAGE_SIZES) {
        const url = images?.find((image) => image.size === size)?.['#text']?.trim();

        // Last.fm returns the same placeholder hash for missing art, which
        // arrives as an empty string rather than as an absent entry.
        if (url) {
            return url;
        }
    }

    return null;
};

const toSyntheticAlbumId = (artist: string, title: string): string =>
    `${encodeURIComponent(artist)}${SYNTHETIC_ID_SEPARATOR}${encodeURIComponent(title)}`;

const toAlbumPageUrl = (artist: string, title: string): null | string => {
    if (!artist || !title) {
        return null;
    }

    return `${ALBUM_PAGE_BASE}${encodeURIComponent(artist)}/${encodeURIComponent(title)}`;
};

const toAlbumId = (mbid: string | undefined, artist: string, title: string): string =>
    mbid?.trim() ? mbid.trim() : toSyntheticAlbumId(artist, title);

/**
 * `album.getInfo` accepts either an mbid or an artist and an album name, and a
 * synthetic id carries both of the latter encoded.
 */
const toAlbumInfoParams = (albumId: string): LastfmParams | null => {
    if (UUID_PATTERN.test(albumId)) {
        return { mbid: albumId };
    }

    const separatorIndex = albumId.indexOf(SYNTHETIC_ID_SEPARATOR);

    if (separatorIndex < 0) {
        return null;
    }

    const artist = decodeURIComponent(albumId.slice(0, separatorIndex));
    const album = decodeURIComponent(albumId.slice(separatorIndex + SYNTHETIC_ID_SEPARATOR.length));

    return artist && album ? { album, artist } : null;
};

const toAlbum = (item: LastfmAlbum): DiscoveryAlbum | null => {
    const title = item.name?.trim();
    // album.search returns artist as a bare string, but artist.getTopAlbums,
    // user.getTopAlbums and tag.getTopAlbums return { name, mbid, url }. A
    // wrong assumption here does not fail loudly: it throws inside the mapper,
    // which the callers turn into empty results.
    const artistValue = item.artist as string | undefined | { name?: string };
    const artist =
        typeof artistValue === 'string' ? artistValue.trim() : (artistValue?.name?.trim() ?? '');

    if (!title) {
        return null;
    }

    return {
        artist,
        // Last.fm identifies an artist by its name, so the name is the artist id.
        artistId: artist || null,
        coverUrl: toCoverUrl(item.image),
        id: toAlbumId(item.mbid, artist, title),
        primaryType: null,
        providerId: 'lastfm',
        sourceUrl: toAlbumPageUrl(artist, title),
        title,
        year: null,
    };
};

/**
 * A chart can repeat an entry, and two albums without an mbid share one
 * synthetic artist::title id, so a feed must drop repeats of an id.
 */
const dedupeById = (albums: DiscoveryAlbum[]): DiscoveryAlbum[] => {
    const seen = new Set<string>();

    return albums.filter((album) => {
        if (seen.has(album.id)) {
            return false;
        }

        seen.add(album.id);

        return true;
    });
};

const toAlbums = (items: LastfmAlbum[]): DiscoveryAlbum[] =>
    dedupeById(
        items.flatMap((item) => {
            const album = toAlbum(item);

            return album ? [album] : [];
        }),
    );

/**
 * Last.fm tag data needs the API key and is not fetched here, so the release
 * metadata is empty rather than absent.
 */
const emptyDetails = (): DiscoveryAlbumDetails => ({
    catalogNumbers: [],
    formats: [],
    genres: [],
    labels: [],
    releaseDate: null,
});

const toTracks = (album: LastfmAlbumInfo['album'], albumId: string): DiscoveryTrack[] => {
    const albumArtist = album?.artist?.trim() || null;

    return toArray(album?.tracks?.track).flatMap((track, index) => {
        const title = track.name?.trim();

        if (!title) {
            return [];
        }

        const rank = Number(track['@attr']?.rank);
        const position = Number.isFinite(rank) && rank > 0 ? rank : index + 1;
        // `duration` arrives as seconds and is the string '0' when Last.fm has
        // no length for the track.
        const durationSec = Number(track.duration);
        const mbid = track.mbid?.trim();

        return [
            {
                artist: albumArtist,
                // album.getInfo returns a flat tracklist with no disc numbers.
                discNumber: 1,
                durationMs:
                    Number.isFinite(durationSec) && durationSec > 0 ? durationSec * 1000 : null,
                id: mbid || `${albumId}#${position}`,
                position,
                title,
            },
        ];
    });
};

const searchAlbums = async (
    query: string,
    opts?: SearchOpts,
    context?: DiscoveryContext,
): Promise<DiscoveryAlbum[]> => {
    const apiKey = apiKeyFor(context);

    if (!apiKey) {
        log.debug('Last.fm album search skipped, no API key configured');

        return [];
    }

    try {
        const data = await requestJson<{
            results?: { albummatches?: { album?: LastfmAlbum[] } };
        }>('album.search', { album: query, limit: opts?.limit ?? DEFAULT_SEARCH_LIMIT }, apiKey);

        return toAlbums(toArray(data?.results?.albummatches?.album));
    } catch (error) {
        log.warn('Last.fm album search failed', { error: String(error) });

        return [];
    }
};

const searchArtists = async (
    query: string,
    opts?: SearchOpts,
    context?: DiscoveryContext,
): Promise<DiscoveryArtist[]> => {
    const apiKey = apiKeyFor(context);

    if (!apiKey) {
        log.debug('Last.fm artist search skipped, no API key configured');

        return [];
    }

    try {
        const data = await requestJson<{
            results?: { artistmatches?: { artist?: LastfmArtist | LastfmArtist[] } };
        }>('artist.search', { artist: query, limit: opts?.limit ?? DEFAULT_SEARCH_LIMIT }, apiKey);

        return toArray(data?.results?.artistmatches?.artist).flatMap((artist) => {
            const name = artist.name?.trim();

            if (!name) {
                return [];
            }

            return [
                {
                    country: null,
                    disambiguation: null,
                    id: name,
                    name,
                    providerId: 'lastfm' as const,
                    type: null,
                },
            ];
        });
    } catch (error) {
        log.warn('Last.fm artist search failed', { error: String(error) });

        return [];
    }
};

const getArtistAlbums = async (
    artistId: string,
    context?: DiscoveryContext,
): Promise<DiscoveryAlbum[]> => {
    const apiKey = apiKeyFor(context);

    if (!apiKey) {
        log.debug('Last.fm artist albums skipped, no API key configured');

        return [];
    }

    try {
        const data = await requestJson<LastfmTopAlbums>(
            'artist.getTopAlbums',
            { artist: artistId, limit: ARTIST_ALBUM_LIMIT },
            apiKey,
        );

        return toAlbums(toArray(data?.topalbums?.album));
    } catch (error) {
        log.warn('Last.fm artist albums failed', { error: String(error) });

        return [];
    }
};

const getUserTopAlbumsFeed = async (
    username: string,
    apiKey: string,
): Promise<DiscoveryFeed | null> => {
    try {
        const data = await requestJson<LastfmTopAlbums>(
            'user.getTopAlbums',
            { limit: FEED_LIMIT, period: USER_PERIOD, user: username },
            apiKey,
        );

        const items = toAlbums(toArray(data?.topalbums?.album));

        return items.length
            ? {
                  id: USER_TOP_ALBUM_FEED_ID,
                  items,
                  personal: true,
                  title: USER_TOP_ALBUM_FEED_TITLE,
              }
            : null;
    } catch (error) {
        log.warn('Last.fm user top albums feed failed', { error: String(error) });

        return null;
    }
};

const getTagTopAlbumsFeed = async (apiKey: string): Promise<DiscoveryFeed | null> => {
    try {
        const data = await requestJson<LastfmTopAlbums>(
            'tag.getTopAlbums',
            { limit: FEED_LIMIT, tag: TAG_FEED_TAG },
            apiKey,
        );

        const items = toAlbums(toArray(data?.topalbums?.album));

        return items.length
            ? { id: TAG_FEED_ID, items, personal: false, title: TAG_FEED_TITLE }
            : null;
    } catch (error) {
        log.warn('Last.fm tag top albums feed failed', { error: String(error) });

        return null;
    }
};

/**
 * Two independent requests, and either may fail: a private or empty profile
 * costs the personal feed only, never the sitewide one.
 */
const getFeeds = async (context?: DiscoveryContext): Promise<DiscoveryFeed[]> => {
    const apiKey = apiKeyFor(context);

    if (!apiKey) {
        log.debug('Last.fm feeds skipped, no API key configured');

        return [];
    }

    const username = context?.credentials?.lastfmUsername?.trim();

    const personal = username ? await getUserTopAlbumsFeed(username, apiKey) : null;
    const sitewide = await getTagTopAlbumsFeed(apiKey);

    return [personal, sitewide].flatMap((feed) => (feed ? [feed] : []));
};

/**
 * Last.fm has no recommendation method (`user.getRecommendedArtists` is not a
 * real endpoint), so this composes one: the user's top artists for the period,
 * then the top albums of each. One request for the artists plus at most one per
 * artist bounds it to four, run sequentially to stay clear of the rate limit.
 */
const getRecommendations = async (context?: DiscoveryContext): Promise<DiscoveryAlbum[]> => {
    const apiKey = apiKeyFor(context);

    if (!apiKey) {
        log.debug('Last.fm recommendations skipped, no API key configured');

        return [];
    }

    const username = context?.credentials?.lastfmUsername?.trim();

    // Nothing personal to compose without a username, and no failure to report.
    if (!username) {
        return [];
    }

    try {
        const data = await requestJson<LastfmTopArtists>(
            'user.getTopArtists',
            { limit: TOP_ARTIST_LIMIT, period: USER_PERIOD, user: username },
            apiKey,
        );

        const artistNames = toArray(data?.topartists?.artist)
            .flatMap((artist) => (artist.name?.trim() ? [artist.name.trim()] : []))
            .slice(0, TOP_ARTIST_LIMIT);

        const albums: DiscoveryAlbum[] = [];
        const seen = new Set<string>();

        for (const artistName of artistNames) {
            const topAlbums = await requestJson<LastfmTopAlbums>(
                'artist.getTopAlbums',
                { artist: artistName, limit: RECOMMENDATION_ALBUM_LIMIT },
                apiKey,
            );

            for (const album of toAlbums(toArray(topAlbums?.topalbums?.album))) {
                // The same album can top two similar artists' charts.
                const key = `${album.artist}|${album.title}`.toLowerCase();

                if (seen.has(key)) {
                    continue;
                }

                seen.add(key);
                albums.push(album);

                if (albums.length >= RECOMMENDATION_LIMIT) {
                    return albums;
                }
            }
        }

        return albums;
    } catch (error) {
        log.warn('Last.fm recommendations failed', { error: String(error) });

        return [];
    }
};

/**
 * The album read answers a tracklist for lastfm-mode albums, whose ids are
 * either an mbid or a synthetic artist::title pair.
 */
const getAlbumDetail = async (
    albumId: string,
    context?: DiscoveryContext,
): Promise<null | { details: DiscoveryAlbumDetails; tracks: DiscoveryTrack[] }> => {
    const apiKey = apiKeyFor(context);

    if (!apiKey) {
        log.debug('Last.fm album detail skipped, no API key configured');

        return null;
    }

    try {
        const params = toAlbumInfoParams(albumId);

        if (!params) {
            log.warn('Last.fm album detail failed', { error: 'unrecognized album id' });

            return null;
        }

        const data = await requestJson<LastfmAlbumInfo>('album.getInfo', params, apiKey);
        const album = data?.album;

        if (!album) {
            return null;
        }

        return { details: emptyDetails(), tracks: toTracks(album, albumId) };
    } catch (error) {
        log.warn('Last.fm album detail failed', { error: String(error) });

        return null;
    }
};

export const lastfmProvider: MetadataProvider = {
    getAlbumDetail,
    getArtistAlbums,
    getFeeds,
    // Last.fm generates recommendations but no playlists.
    getPlaylistFeeds: async (): Promise<DiscoveryFeed[]> => [],
    getRecommendations,
    id: 'lastfm',
    searchAlbums,
    searchArtists,
};
