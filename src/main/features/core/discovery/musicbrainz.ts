import { requestJson } from './shared';

import log from '/@/main/logger';
import {
    DiscoveryAlbum,
    DiscoveryAlbumDetails,
    DiscoveryArtist,
    DiscoveryFeed,
    DiscoveryTrack,
    MetadataProvider,
    SearchOpts,
} from '/@/shared/types/discovery-types';

const BASE_URL = 'https://musicbrainz.org/ws/2/';

const COVER_ART_BASE = 'https://coverartarchive.org/release-group/';

const RELEASE_GROUP_PAGE_BASE = 'https://musicbrainz.org/release-group/';

const DEFAULT_LIMIT = 25;

const ARTIST_ALBUMS_LIMIT = 100;

const RELEASE_BROWSE_LIMIT = 25;

/**
 * One release lookup answers both the tracklist and the release metadata, so the
 * label and genre relations ride along with the recording relations rather than
 * costing the album detail a second request.
 */
const RELEASE_DETAIL_INC = 'recordings+artist-credits+media+labels+genres';

/** Genres are editorial and can be numerous on a well-tagged release. */
const MAX_GENRES = 8;

type ArtistCredit = {
    artist?: { id?: string; name?: string };
    joinphrase?: string;
    name?: string;
};

type MusicBrainzArtist = {
    country?: string;
    disambiguation?: string;
    id?: string;
    name?: string;
    type?: string;
};

type MusicBrainzArtistSearch = {
    artists?: MusicBrainzArtist[];
};

type MusicBrainzGenre = {
    name?: string;
};

type MusicBrainzLabel = {
    name?: string;
};

type MusicBrainzLabelInfo = {
    'catalog-number'?: string;
    label?: MusicBrainzLabel;
};

type MusicBrainzMedium = {
    format?: string;
    position?: number;
    tracks?: MusicBrainzTrack[];
};

type MusicBrainzRelease = {
    date?: string;
    genres?: MusicBrainzGenre[];
    'label-info'?: MusicBrainzLabelInfo[];
    labels?: MusicBrainzLabel[];
    media?: MusicBrainzMedium[];
};

type MusicBrainzReleaseBrowse = {
    releases?: MusicBrainzReleaseSummary[];
};

type MusicBrainzReleaseGroup = {
    'artist-credit'?: ArtistCredit[];
    'first-release-date'?: string;
    id?: string;
    'primary-type'?: null | string;
    title?: string;
};

type MusicBrainzReleaseGroupSearch = {
    'release-groups'?: MusicBrainzReleaseGroup[];
};

type MusicBrainzReleaseSummary = {
    id?: string;
    media?: { position?: number }[];
    status?: string;
};

type MusicBrainzTrack = {
    'artist-credit'?: ArtistCredit[];
    id?: string;
    length?: null | number;
    position?: number;
    recording?: {
        'artist-credit'?: ArtistCredit[];
        id?: string;
        title?: string;
    };
    title?: string;
};

/**
 * MusicBrainz writes an artist's display name on the credit itself and the
 * separators ("&", "feat.") in `joinphrase`, so the string is rebuilt the way
 * the API renders it.
 */
const joinArtistCredit = (credit?: ArtistCredit[]): null | string => {
    if (!credit?.length) {
        return null;
    }

    const joined = credit
        .map((entry) => `${entry.name ?? entry.artist?.name ?? ''}${entry.joinphrase ?? ''}`)
        .join('')
        .trim();

    return joined || null;
};

const firstArtistId = (credit?: ArtistCredit[]): null | string => credit?.[0]?.artist?.id ?? null;

/** Partial dates are common in MusicBrainz; only a full year is worth showing. */
const toYear = (date?: null | string): null | string => {
    const year = date?.slice(0, 4);

    return year?.length === 4 ? year : null;
};

/**
 * MusicBrainz leaves optional fields as empty strings, and one value can repeat
 * across labels or media, so values are trimmed and deduplicated here.
 */
const uniqueStrings = (values: (null | string | undefined)[]): string[] => [
    ...new Set(values.flatMap((value) => (value?.trim() ? [value.trim()] : []))),
];

const toAlbum = (group: MusicBrainzReleaseGroup): DiscoveryAlbum | null => {
    const { id, title } = group;

    if (!id || !title) {
        return null;
    }

    const credit = group['artist-credit'];

    return {
        artist: joinArtistCredit(credit) ?? '',
        artistId: firstArtistId(credit),
        coverUrl: `${COVER_ART_BASE}${id}/front-250`,
        id,
        primaryType: group['primary-type'] ?? null,
        providerId: 'musicbrainz',
        sourceUrl: `${RELEASE_GROUP_PAGE_BASE}${id}`,
        title,
        year: toYear(group['first-release-date']),
    };
};

const toAlbums = (groups?: MusicBrainzReleaseGroup[]): DiscoveryAlbum[] =>
    (groups ?? []).flatMap((group) => {
        const album = toAlbum(group);

        return album ? [album] : [];
    });

const toAlbumDetails = (release: MusicBrainzRelease): DiscoveryAlbumDetails => ({
    catalogNumbers: uniqueStrings(
        (release['label-info'] ?? []).map((info) => info['catalog-number']),
    ),
    formats: uniqueStrings((release.media ?? []).map((medium) => medium.format)),
    // Genres are editorial tags that many older releases simply do not have, so
    // they are capped and callers must be able to render nothing for them.
    genres: uniqueStrings((release.genres ?? []).map((genre) => genre.name)).slice(0, MAX_GENRES),
    labels: uniqueStrings((release.labels ?? []).map((label) => label.name)),
    releaseDate: release.date?.trim() || null,
});

const toArtist = (artist: MusicBrainzArtist): DiscoveryArtist | null => {
    const { id, name } = artist;

    if (!id || !name) {
        return null;
    }

    return {
        country: artist.country ?? null,
        disambiguation: artist.disambiguation ?? null,
        id,
        name,
        providerId: 'musicbrainz',
        type: artist.type ?? null,
    };
};

const toTracks = (release: MusicBrainzRelease): DiscoveryTrack[] =>
    (release.media ?? []).flatMap((medium) => {
        const discNumber = medium.position ?? 1;

        return (medium.tracks ?? []).flatMap((track, index) => {
            const recording = track.recording;
            const id = track.id ?? recording?.id;
            const title = track.title ?? recording?.title;

            if (!id || !title) {
                return [];
            }

            return [
                {
                    artist:
                        joinArtistCredit(track['artist-credit']) ??
                        joinArtistCredit(recording?.['artist-credit']),
                    discNumber,
                    durationMs: track.length ?? null,
                    id,
                    position: track.position ?? index + 1,
                    title,
                },
            ];
        });
    });

/**
 * A release group usually holds several pressings. Official releases carry the
 * canonical tracklist, and among those the release with the most media holds the
 * full multi-disc tracklist.
 */
const pickRelease = (
    releases?: MusicBrainzReleaseSummary[],
): MusicBrainzReleaseSummary | undefined => {
    const identified = (releases ?? []).filter((release) => release.id);

    if (!identified.length) {
        return undefined;
    }

    const official = identified.filter((release) => release.status?.toLowerCase() === 'official');

    const candidates = official.length ? official : identified;

    return candidates.reduce((best, release) =>
        (release.media?.length ?? 0) > (best.media?.length ?? 0) ? release : best,
    );
};

/**
 * The browse picks which pressing to show and the detail request is the lookup
 * that carries its tracklist and release metadata, so every album read resolves
 * the same release here instead of picking one of its own.
 */
const fetchRelease = async (albumId: string): Promise<MusicBrainzRelease | null> => {
    const browse = await requestJson<MusicBrainzReleaseBrowse>(`${BASE_URL}release/`, {
        params: {
            fmt: 'json',
            inc: 'media',
            limit: RELEASE_BROWSE_LIMIT,
            'release-group': albumId,
        },
    });

    const release = pickRelease(browse.releases);

    if (!release?.id) {
        return null;
    }

    // `inc` separators stay literal instead of going through params
    // serialization, which would turn the `+` into an encoded character.
    return requestJson<MusicBrainzRelease>(
        `${BASE_URL}release/${release.id}?inc=${RELEASE_DETAIL_INC}&fmt=json`,
    );
};

const searchAlbums = async (query: string, opts?: SearchOpts): Promise<DiscoveryAlbum[]> => {
    try {
        const response = await requestJson<MusicBrainzReleaseGroupSearch>(
            `${BASE_URL}release-group/`,
            {
                // `dismax` makes MusicBrainz escape the user's characters, so the
                // raw query is passed through instead of hand-built Lucene syntax.
                params: {
                    dismax: 'true',
                    fmt: 'json',
                    limit: opts?.limit ?? DEFAULT_LIMIT,
                    query,
                },
            },
        );

        return toAlbums(response['release-groups']);
    } catch (error) {
        log.error('MusicBrainz album search failed', { error: String(error) });
        throw error;
    }
};

const searchArtists = async (query: string, opts?: SearchOpts): Promise<DiscoveryArtist[]> => {
    try {
        const response = await requestJson<MusicBrainzArtistSearch>(`${BASE_URL}artist/`, {
            params: { fmt: 'json', limit: opts?.limit ?? DEFAULT_LIMIT, query },
        });

        return (response.artists ?? []).flatMap((artist) => {
            const normalized = toArtist(artist);

            return normalized ? [normalized] : [];
        });
    } catch (error) {
        log.error('MusicBrainz artist search failed', { error: String(error) });
        throw error;
    }
};

const getArtistAlbums = async (artistId: string): Promise<DiscoveryAlbum[]> => {
    try {
        const response = await requestJson<MusicBrainzReleaseGroupSearch>(
            `${BASE_URL}release-group/`,
            {
                params: {
                    artist: artistId,
                    fmt: 'json',
                    limit: ARTIST_ALBUMS_LIMIT,
                },
            },
        );

        return toAlbums(response['release-groups']);
    } catch (error) {
        log.error('MusicBrainz artist albums failed', { error: String(error) });
        throw error;
    }
};

const getAlbumDetails = async (albumId: string): Promise<DiscoveryAlbumDetails | null> => {
    try {
        const release = await fetchRelease(albumId);

        return release ? toAlbumDetails(release) : null;
    } catch (error) {
        log.error('MusicBrainz album details failed', { error: String(error) });
        throw error;
    }
};

const getAlbumTracks = async (albumId: string): Promise<DiscoveryTrack[]> => {
    try {
        const release = await fetchRelease(albumId);

        return release ? toTracks(release) : [];
    } catch (error) {
        log.error('MusicBrainz album tracks failed', { error: String(error) });
        throw error;
    }
};

export const musicbrainzProvider: MetadataProvider = {
    getAlbumDetails,
    getAlbumTracks,
    getArtistAlbums,
    getFeeds: async (): Promise<DiscoveryFeed[]> => [],
    // MusicBrainz has no per-user data, so it has neither playlists nor recommendations.
    getPlaylistFeeds: async (): Promise<DiscoveryFeed[]> => [],
    getRecommendations: async (): Promise<DiscoveryAlbum[]> => [],
    id: 'musicbrainz',
    searchAlbums,
    searchArtists,
};
