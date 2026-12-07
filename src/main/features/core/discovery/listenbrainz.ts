import { requestJson } from './shared';

import log from '/@/main/logger';
import {
    DiscoveryAlbum,
    DiscoveryAlbumDetails,
    DiscoveryArtist,
    DiscoveryContext,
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

/**
 * Generated playlists are marked only by this extension block: their titles are
 * user-editable, so a title such as "Copy of Daily Jams for rob, 2025-09-19 Fri"
 * cannot be used to tell a generated playlist from a hand-made one.
 */
const JSPF_PLAYLIST_EXTENSION = 'https://musicbrainz.org/doc/jspf#playlist';

const RECORDING_IDENTIFIER_PREFIX = 'https://musicbrainz.org/recording/';

/**
 * One refresh costs at most 1 listing + 3 playlist fetches + 3 metadata batches.
 * Keeping three playlists, and one metadata batch each, is what bounds it.
 */
const PLAYLIST_FEED_LIMIT = 3;

const SOURCE_PATCH_TITLES: Record<string, string> = {
    'daily-jams': 'Daily Jams',
    'weekly-exploration': 'Weekly Exploration',
    'weekly-jams': 'Weekly Jams',
};

const FRESH_RELEASES_DAYS = 7;

const POPULAR_RELEASE_GROUP_COUNT = 25;

const FOR_YOU_FEED_ID = 'for-you';

const FOR_YOU_FEED_TITLE = 'For you';

/** Ask for far more than one screen: albums, not recordings, are what we show, and recordings cluster onto few albums. */
const RECOMMENDATION_LIMIT = 200;

/**
 * One metadata call resolves a whole batch. Verified against the live service:
 * batches up to 100 resolve, so this splits the list into chunks of that size
 * instead of one oversized request.
 */
const METADATA_BATCH_SIZE = 100;

/**
 * ListenBrainz documents the envelope (`payload`) but not the key that holds the
 * array for every endpoint, so both known spellings are accepted.
 */
const ITEM_LIST_KEYS = ['release_groups', 'releases'];

type ListenBrainzJspfPlaylistExtension = {
    additional_metadata?: {
        algorithm_metadata?: { source_patch?: string };
    };
};

type ListenBrainzPayload = {
    payload?: unknown;
};

type ListenBrainzPlaylist = {
    playlist?: {
        title?: string;
        /** Each entry is a JSPF track; `identifier` is an array of URLs. */
        track?: { identifier?: string[] }[];
    };
};

type ListenBrainzPlaylistList = {
    playlists?: { playlist?: ListenBrainzPlaylistSummary }[];
};

/** The listing entry carries no tracks (`track` comes back as `[{}]`). */
type ListenBrainzPlaylistSummary = {
    date?: null | string;
    extension?: null | Record<string, unknown>;
    identifier?: string;
    title?: string;
};

type ListenBrainzRecommendation = {
    payload?: {
        mbids?: ListenBrainzRecommendedRecording[];
    };
};

type ListenBrainzRecommendedRecording = {
    recording_mbid?: string;
};

/**
 * `/metadata/recording/` answers with an object keyed by recording mbid, and
 * only carries the release fields when `inc=artist+release` was requested.
 */
type ListenBrainzRecordingMetadata = {
    artist?: { name?: string };
    /** The recording itself, which is what a feed row is suggested by. */
    recording?: { length?: null | number; name?: string };
    release?: {
        album_artist_name?: null | string;
        caa_release_mbid?: null | string;
        name?: string;
        release_group_mbid?: string;
        year?: null | number;
    };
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

/**
 * fresh-releases lists releases rather than release groups, and every release of
 * one group maps to the same album id, so a feed must drop the repeats or two
 * cards in one row share a React key.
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

const toAlbums = (payload: unknown): DiscoveryAlbum[] =>
    dedupeById(
        toItems(payload).flatMap((item) => {
            const album = toAlbum(item);

            return album ? [album] : [];
        }),
    );

const toRecommendedAlbum = (record: ListenBrainzRecordingMetadata): DiscoveryAlbum | null => {
    const recording = record.recording;
    const release = record.release;
    const id = release?.release_group_mbid;

    // A tracklist lookup keys off the release group, so a record without one
    // cannot become a selectable album card.
    if (!id) {
        return null;
    }

    const coverUrl = release?.caa_release_mbid
        ? `${COVER_ART_RELEASE_BASE}${release.caa_release_mbid}/front-250`
        : `${COVER_ART_BASE}${id}/front-250`;

    return {
        artist: release?.album_artist_name ?? record.artist?.name ?? '',
        artistId: null,
        coverUrl,
        id,
        // The metadata endpoint does not carry a release-group primary type.
        primaryType: null,
        providerId: 'listenbrainz',
        sourceUrl: `${RELEASE_GROUP_PAGE_BASE}${id}`,
        // The recording that resolved to this album is the reason it is on the
        // feed, so it travels with the album for the card to show and preview.
        suggestedTrack: recording?.name
            ? { durationMs: recording.length ?? null, title: recording.name }
            : undefined,
        title: release?.name ?? '',
        year: typeof release?.year === 'number' ? String(release.year) : null,
    };
};

const toRecommendedAlbums = (
    metadata: Record<string, ListenBrainzRecordingMetadata>,
): DiscoveryAlbum[] => {
    const seen = new Set<string>();
    const albums: DiscoveryAlbum[] = [];

    for (const record of Object.values(metadata ?? {})) {
        const album = toRecommendedAlbum(record);

        // Two recommended recordings from one album must not make two cards, so
        // the first recording to produce an album is the one kept, and with it
        // the only suggested track that album can carry.
        if (!album || seen.has(album.id)) {
            continue;
        }

        seen.add(album.id);
        albums.push(album);
    }

    return albums;
};

const toRecommendationMbids = (payload?: ListenBrainzRecommendation['payload']): string[] =>
    (payload?.mbids ?? [])
        .flatMap((entry) => (entry.recording_mbid ? [entry.recording_mbid] : []))
        .slice(0, RECOMMENDATION_LIMIT);

/**
 * One metadata call resolves a whole batch, so a long recording list is split at
 * `METADATA_BATCH_SIZE` instead of becoming one oversized request. Chunks run
 * sequentially on purpose: `requestJson` already serialises to one request per
 * second, and a burst of parallel calls is what the policy forbids.
 */
const resolveRecordingAlbums = async (recordingMbids: string[]): Promise<DiscoveryAlbum[]> => {
    const resolved: Record<string, ListenBrainzRecordingMetadata> = {};

    for (let index = 0; index < recordingMbids.length; index += METADATA_BATCH_SIZE) {
        const batch = recordingMbids.slice(index, index + METADATA_BATCH_SIZE);

        const metadata = await requestJson<Record<string, ListenBrainzRecordingMetadata>>(
            `${BASE_URL}metadata/recording/?recording_mbids=${batch.join(',')}&inc=artist+release`,
        );

        Object.assign(resolved, metadata);
    }

    // Two recordings from one album collapse to one album here, so a playlist
    // never repeats a card.
    return toRecommendedAlbums(resolved);
};

const toSourcePatch = (playlist: ListenBrainzPlaylistSummary): null | string => {
    const extension = playlist.extension?.[JSPF_PLAYLIST_EXTENSION] as
        ListenBrainzJspfPlaylistExtension | undefined;

    return extension?.additional_metadata?.algorithm_metadata?.source_patch ?? null;
};

/** The listing gives a playlist page URL; the playlist endpoint wants the uuid. */
const toPlaylistUuid = (identifier?: string): null | string => {
    const uuid = identifier?.replace(/\/+$/, '').split('/').pop();

    return uuid ? uuid : null;
};

/** JSPF `identifier` is an array of URLs; only MusicBrainz recordings resolve. */
const toRecordingMbids = (playlist?: ListenBrainzPlaylist['playlist']): string[] =>
    (playlist?.track ?? []).flatMap((track) => {
        const identifier = Array.isArray(track?.identifier) ? track.identifier[0] : undefined;

        return identifier?.startsWith(RECORDING_IDENTIFIER_PREFIX)
            ? [identifier.slice(RECORDING_IDENTIFIER_PREFIX.length)]
            : [];
    });

const toPlaylistTitle = (patch: string, playlist: ListenBrainzPlaylistSummary) =>
    SOURCE_PATCH_TITLES[patch] ?? playlist.title ?? patch;

/**
 * The listing repeats the same patch once per run, so each patch keeps only its
 * newest playlist. Newest first makes the cap drop the oldest runs rather than an
 * arbitrary set, and the patch name breaks ties so the result is stable.
 */
const selectGeneratedPlaylists = (
    listing: ListenBrainzPlaylistList,
): { patch: string; playlist: ListenBrainzPlaylistSummary }[] => {
    const newestByPatch = new Map<string, ListenBrainzPlaylistSummary>();

    for (const entry of listing?.playlists ?? []) {
        const playlist = entry?.playlist;
        const patch = playlist ? toSourcePatch(playlist) : null;

        // A playlist without the algorithm marker was made by hand.
        if (!playlist || !patch) {
            continue;
        }

        const current = newestByPatch.get(patch);

        if (!current || (playlist.date ?? '') >= (current.date ?? '')) {
            newestByPatch.set(patch, playlist);
        }
    }

    return [...newestByPatch.entries()]
        .sort(
            ([patchA, playlistA], [patchB, playlistB]) =>
                (playlistB.date ?? '').localeCompare(playlistA.date ?? '') ||
                patchA.localeCompare(patchB),
        )
        .slice(0, PLAYLIST_FEED_LIMIT)
        .map(([patch, playlist]) => ({ patch, playlist }));
};

/**
 * Per-user recommendations, resolved in a handful of requests: the
 * collaborative-filtered recording list, then metadata calls over chunks of those
 * recordings. Twenty recordings collapse to only a few albums, so the list asked
 * for is deliberately much larger than what fits on screen.
 */
const getRecommendations = async (context?: DiscoveryContext): Promise<DiscoveryAlbum[]> => {
    const username = context?.credentials?.listenbrainzUsername;

    // No username is a normal state, not a failure: nothing personal to fetch.
    if (!username) {
        return [];
    }

    try {
        const recommendations = await requestJson<ListenBrainzRecommendation>(
            `${BASE_URL}cf/recommendation/user/${encodeURIComponent(username)}/recording?count=${RECOMMENDATION_LIMIT}`,
        );

        const recordingMbids = toRecommendationMbids(recommendations?.payload);

        if (!recordingMbids.length) {
            return [];
        }

        return await resolveRecordingAlbums(recordingMbids);
    } catch (error) {
        // A 401/403/404 here means the profile is not public, or the user has no
        // listening history yet. Both are expected and must degrade quietly.
        log.error('ListenBrainz recommendations failed', { error: String(error) });

        return [];
    }
};

const getFeeds = async (context?: DiscoveryContext): Promise<DiscoveryFeed[]> => {
    try {
        const freshReleases = await requestJson<ListenBrainzPayload>(
            `${BASE_URL}explore/fresh-releases/?days=${FRESH_RELEASES_DAYS}`,
        );

        const popularReleaseGroups = await requestJson<ListenBrainzPayload>(
            `${BASE_URL}stats/sitewide/release-groups?range=week&count=${POPULAR_RELEASE_GROUP_COUNT}&offset=0`,
        );

        const recommendations = await getRecommendations(context);

        const feeds: DiscoveryFeed[] = [
            {
                id: 'fresh-releases',
                items: toAlbums(freshReleases?.payload),
                personal: false,
                title: 'Fresh releases',
            },
            {
                id: 'popular-release-groups',
                items: toAlbums(popularReleaseGroups?.payload),
                personal: false,
                title: 'Popular release groups',
            },
        ];

        // A user without history, or a private profile, yields no recommendations.
        // Dropping only this feed keeps the sitewide ones on screen.
        if (recommendations.length) {
            feeds.unshift({
                id: FOR_YOU_FEED_ID,
                items: recommendations,
                personal: true,
                title: FOR_YOU_FEED_TITLE,
            });
        }

        return feeds;
    } catch (error) {
        log.error('ListenBrainz feeds failed', { error: String(error) });
        throw error;
    }
};

/**
 * ListenBrainz exposes no anonymous catalog endpoint: its popularity API now
 * requires an auth token and is not a catalog anyway. Artist releases are
 * resolved by the catalog provider (MusicBrainz), so this returns nothing.
 */
const getArtistAlbums = async (): Promise<DiscoveryAlbum[]> => [];

/**
 * Generated playlists are the algorithm patches ListenBrainz writes into the
 * user's own playlist listing. One refresh costs at most 1 listing + 3 playlist
 * fetches + 3 metadata batches, because each kept playlist is fetched once and
 * capped at one metadata batch.
 */
const getPlaylistFeeds = async (context?: DiscoveryContext): Promise<DiscoveryFeed[]> => {
    const username = context?.credentials?.listenbrainzUsername;

    // No username is a normal state, not a failure: nothing personal to fetch.
    if (!username) {
        return [];
    }

    let listing: ListenBrainzPlaylistList;

    try {
        listing = await requestJson<ListenBrainzPlaylistList>(
            `${BASE_URL}user/${encodeURIComponent(username)}/playlists`,
        );
    } catch (error) {
        // A private profile, or a user who never generated a playlist.
        log.error('ListenBrainz playlist listing failed', { error: String(error) });

        return [];
    }

    const feeds: DiscoveryFeed[] = [];

    for (const { patch, playlist } of selectGeneratedPlaylists(listing)) {
        const uuid = toPlaylistUuid(playlist.identifier);

        if (!uuid) {
            continue;
        }

        try {
            const detail = await requestJson<ListenBrainzPlaylist>(`${BASE_URL}playlist/${uuid}`);
            // Capped at one batch so the per-refresh request budget holds.
            const recordingMbids = toRecordingMbids(detail?.playlist).slice(0, METADATA_BATCH_SIZE);

            if (!recordingMbids.length) {
                continue;
            }

            const items = await resolveRecordingAlbums(recordingMbids);

            if (items.length) {
                feeds.push({
                    id: `playlist-${patch}`,
                    items,
                    personal: true,
                    title: toPlaylistTitle(patch, playlist),
                });
            }
        } catch (error) {
            // One unreadable playlist must not take the others off the page.
            log.error('ListenBrainz playlist failed', { error: String(error), patch });
        }
    }

    return feeds;
};

export const listenbrainzProvider: MetadataProvider = {
    // The catalog provider holds the release behind a release group, so neither
    // the release metadata nor its tracklist is ListenBrainz's to answer.
    getAlbumDetail: async (): Promise<null | {
        details: DiscoveryAlbumDetails;
        tracks: DiscoveryTrack[];
    }> => null,
    getArtistAlbums,
    getFeeds,
    getPlaylistFeeds,
    getRecommendations,
    id: 'listenbrainz',
    searchAlbums: async (): Promise<DiscoveryAlbum[]> => [],
    searchArtists: async (): Promise<DiscoveryArtist[]> => [],
};
