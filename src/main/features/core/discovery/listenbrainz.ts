import { requestJson } from './shared';

import log from '/@/main/logger';
import {
    DiscoveryAlbum,
    DiscoveryArtist,
    DiscoveryFeed,
    DiscoveryTrack,
    MetadataProvider,
} from '/@/shared/types/discovery-types';

const BASE_URL = 'https://api.listenbrainz.org/1/';

const COVER_ART_BASE = 'https://coverartarchive.org/release-group/';

/**
 * `caa_release_mbid` identifies a *release*, not a release group, so it must be
 * looked up under /release/. Using the release-group path with a release id
 * returns 404 for every item.
 */
const COVER_ART_RELEASE_BASE = 'https://coverartarchive.org/release/';

const RELEASE_GROUP_PAGE_BASE = 'https://musicbrainz.org/release-group/';

const FRESH_RELEASES_DAYS = 7;

const POPULAR_RELEASE_GROUP_COUNT = 25;

/**
 * ListenBrainz documents the envelope (`payload`) but not the key that holds the
 * array for every endpoint, so both known spellings are accepted.
 */
const ITEM_LIST_KEYS = ['release_groups', 'releases'];

type ListenBrainzPayload = {
    payload?: unknown;
};

type ListenBrainzReleaseItem = {
    artist?: { name?: string };
    artist_credit_name?: string;
    artist_mbids?: null | string[];
    artist_name?: string;
    caa_release_mbid?: null | string;
    date?: null | string;
    id?: string;
    name?: string;
    release_date?: null | string;
    release_group?: { date?: null | string; id?: string; name?: string };
    release_group_mbid?: string;
    release_group_name?: string;
    release_group_primary_type?: null | string;
    release_name?: string;
};

/** Only a full year is worth showing; ListenBrainz dates are often partial. */
const toYear = (date?: null | string): null | string => {
    const year = date?.slice(0, 4);

    return year?.length === 4 ? year : null;
};

const toAlbum = (item: ListenBrainzReleaseItem): DiscoveryAlbum | null => {
    const releaseGroup = item.release_group;
    const id = item.release_group_mbid ?? releaseGroup?.id ?? item.id;
    const title = releaseGroup?.name ?? item.release_name ?? item.release_group_name ?? item.name;

    if (!id || !title) {
        return null;
    }

    // Prefer the release that ListenBrainz says has art, but resolve it under
    // /release/; otherwise fall back to the release group.
    const coverUrl = item.caa_release_mbid
        ? `${COVER_ART_RELEASE_BASE}${item.caa_release_mbid}/front-250`
        : `${COVER_ART_BASE}${id}/front-250`;

    return {
        artist: item.artist?.name ?? item.artist_credit_name ?? item.artist_name ?? '',
        artistId: item.artist_mbids?.[0] ?? null,
        coverUrl,
        id,
        primaryType: item.release_group_primary_type ?? null,
        providerId: 'listenbrainz',
        sourceUrl: `${RELEASE_GROUP_PAGE_BASE}${id}`,
        title,
        year: toYear(item.release_date ?? releaseGroup?.date ?? item.date),
    };
};

/**
 * Accepts the payload itself when it is an array, otherwise the first array found
 * under a known key. Any other shape yields no items rather than a guess.
 */
const toItems = (payload: unknown): ListenBrainzReleaseItem[] => {
    if (Array.isArray(payload)) {
        return payload as ListenBrainzReleaseItem[];
    }

    if (!payload || typeof payload !== 'object') {
        return [];
    }

    const record = payload as Record<string, unknown>;

    for (const key of ITEM_LIST_KEYS) {
        const candidate = record[key];

        if (Array.isArray(candidate)) {
            return candidate as ListenBrainzReleaseItem[];
        }
    }

    return [];
};

const toAlbums = (payload: unknown): DiscoveryAlbum[] =>
    toItems(payload).flatMap((item) => {
        const album = toAlbum(item);

        return album ? [album] : [];
    });

const getFeeds = async (): Promise<DiscoveryFeed[]> => {
    try {
        const freshReleases = await requestJson<ListenBrainzPayload>(
            `${BASE_URL}explore/fresh-releases/?days=${FRESH_RELEASES_DAYS}`,
        );

        const popularReleaseGroups = await requestJson<ListenBrainzPayload>(
            `${BASE_URL}stats/sitewide/release-groups?range=week&count=${POPULAR_RELEASE_GROUP_COUNT}&offset=0`,
        );

        return [
            {
                id: 'fresh-releases',
                items: toAlbums(freshReleases?.payload),
                title: 'Fresh releases',
            },
            {
                id: 'popular-release-groups',
                items: toAlbums(popularReleaseGroups?.payload),
                title: 'Popular release groups',
            },
        ];
    } catch (error) {
        log.error('ListenBrainz feeds failed', { error: String(error) });
        throw error;
    }
};

const getArtistAlbums = async (artistId: string): Promise<DiscoveryAlbum[]> => {
    try {
        const response = await requestJson<ListenBrainzPayload>(
            `${BASE_URL}popularity/top-release-groups-for-artist/${encodeURIComponent(artistId)}`,
        );

        return toAlbums(response.payload);
    } catch (error) {
        log.error('ListenBrainz artist albums failed', { error: String(error) });
        throw error;
    }
};

// ListenBrainz has no catalog, so search and tracklist lookups are not answered here.
export const listenbrainzProvider: MetadataProvider = {
    getAlbumTracks: async (): Promise<DiscoveryTrack[]> => [],
    getArtistAlbums,
    getFeeds,
    id: 'listenbrainz',
    searchAlbums: async (): Promise<DiscoveryAlbum[]> => [],
    searchArtists: async (): Promise<DiscoveryArtist[]> => [],
};
