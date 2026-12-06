import axios from 'axios';

import log from '/@/main/logger';
import { PreviewRequest, PreviewSource } from '/@/shared/types/discovery-types';

/**
 * Previews come from public clip catalogs (iTunes, Deezer), not from the
 * MetaBrainz services, so they bypass `requestJson` and its rate limiting.
 */
const ITUNES_SEARCH_URL = 'https://itunes.apple.com/search';

const DEEZER_SEARCH_URL = 'https://api.deezer.com/search';

const REQUEST_TIMEOUT_MS = 8000;

const RESULT_LIMIT = 8;

/**
 * A candidate whose full length is far from the request's duration is a
 * different recording (live, remix, cover), and a 30 second clip of the wrong
 * song is worse than no clip, so such candidates are dropped entirely.
 */
const MAX_DURATION_DELTA_MS = 15_000;

type Candidate = {
    album: null | string;
    artist: string;
    durationMs: null | number;
    provider: PreviewSource['provider'];
    title: string;
    url: string;
};

type DeezerResult = {
    album?: { title?: string };
    artist?: { name?: string };
    duration?: number;
    preview?: string;
    title?: string;
};

type ItunesResult = {
    artistName?: string;
    collectionName?: string;
    previewUrl?: string;
    trackName?: string;
    trackTimeMillis?: number;
};

type PreviewSearcher = {
    id: PreviewSource['provider'];
    search: (request: PreviewRequest) => Promise<Candidate[]>;
};

type ScoredCandidate = {
    albumMatch: boolean;
    candidate: Candidate;
    durationDelta: number;
    exactTitle: boolean;
};

const FEATURING = /\s(?:feat|featuring|ft)\b.*$/;

const normalize = (value: null | string | undefined): string =>
    (value ?? '')
        .normalize('NFKD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        // Apostrophes join words ("don't" and "dont" must compare equal); every
        // other separator becomes a space so punctuation never splits a match.
        .replace(/['\u2018\u2019`]/g, '')
        .replace(/[^\p{L}\p{N}]+/gu, ' ')
        .trim();

const artistKey = (value: null | string | undefined): string =>
    normalize(value).replace(FEATURING, '').trim();

const words = (value: string): string[] => value.split(' ').filter(Boolean);

/**
 * Whole-word containment, so "portishead" does not match "portishead tribute".
 */
const containsPhrase = (haystack: string, needle: string): boolean => {
    const hay = words(haystack);
    const pin = words(needle);

    if (pin.length === 0 || pin.length > hay.length) {
        return false;
    }

    for (let start = 0; start + pin.length <= hay.length; start += 1) {
        if (pin.every((word, offset) => hay[start + offset] === word)) {
            return true;
        }
    }

    return false;
};

const isSamePhrase = (a: string, b: string): boolean =>
    Boolean(a) && Boolean(b) && (containsPhrase(a, b) || containsPhrase(b, a));

const compareCandidates = (a: ScoredCandidate, b: ScoredCandidate): number => {
    if (a.exactTitle !== b.exactTitle) {
        return a.exactTitle ? -1 : 1;
    }

    if (a.durationDelta !== b.durationDelta) {
        return a.durationDelta - b.durationDelta;
    }

    if (a.albumMatch !== b.albumMatch) {
        return a.albumMatch ? -1 : 1;
    }

    return 0;
};

const scoreCandidate = (candidate: Candidate, request: PreviewRequest): null | ScoredCandidate => {
    const requestArtist = artistKey(request.artist);
    const requestTitle = normalize(request.title);

    if (!requestArtist || !requestTitle) {
        return null;
    }

    const candidateArtist = artistKey(candidate.artist);
    const candidateTitle = normalize(candidate.title);

    // The catalog artist may carry a "feat." suffix, but it may not be a
    // different artist that merely contains the requested name.
    if (!containsPhrase(candidateArtist, requestArtist)) {
        return null;
    }

    if (!isSamePhrase(candidateTitle, requestTitle)) {
        return null;
    }

    let durationDelta = Number.POSITIVE_INFINITY;

    if (typeof request.durationMs === 'number' && typeof candidate.durationMs === 'number') {
        durationDelta = Math.abs(candidate.durationMs - request.durationMs);

        if (durationDelta > MAX_DURATION_DELTA_MS) {
            return null;
        }
    }

    return {
        albumMatch: isSamePhrase(normalize(request.album), normalize(candidate.album)),
        candidate,
        durationDelta,
        exactTitle: candidateTitle === requestTitle,
    };
};

const selectBest = (candidates: Candidate[], request: PreviewRequest): Candidate | null => {
    const scored = candidates.flatMap((candidate) => {
        const result = scoreCandidate(candidate, request);

        return result ? [result] : [];
    });

    scored.sort(compareCandidates);

    return scored[0]?.candidate ?? null;
};

const searchItunes = async (request: PreviewRequest): Promise<Candidate[]> => {
    const response = await axios.get<{ results?: ItunesResult[] }>(ITUNES_SEARCH_URL, {
        params: {
            entity: 'song',
            limit: RESULT_LIMIT,
            media: 'music',
            term: `${request.artist} ${request.title}`,
        },
        timeout: REQUEST_TIMEOUT_MS,
    });

    return (response.data.results ?? []).flatMap<Candidate>((result) => {
        if (!result.artistName || !result.previewUrl || !result.trackName) {
            return [];
        }

        return [
            {
                album: result.collectionName ?? null,
                artist: result.artistName,
                durationMs: result.trackTimeMillis ?? null,
                provider: 'itunes',
                title: result.trackName,
                url: result.previewUrl,
            },
        ];
    });
};

const searchDeezer = async (request: PreviewRequest): Promise<Candidate[]> => {
    const response = await axios.get<{ data?: DeezerResult[] }>(DEEZER_SEARCH_URL, {
        params: {
            limit: RESULT_LIMIT,
            q: `${request.artist} ${request.title}`,
        },
        timeout: REQUEST_TIMEOUT_MS,
    });

    return (response.data.data ?? []).flatMap<Candidate>((result) => {
        if (!result.preview || !result.title) {
            return [];
        }

        return [
            {
                album: result.album?.title ?? null,
                artist: result.artist?.name ?? '',
                durationMs: typeof result.duration === 'number' ? result.duration * 1000 : null,
                provider: 'deezer',
                title: result.title,
                url: result.preview,
            },
        ];
    });
};

const SEARCHERS: PreviewSearcher[] = [
    { id: 'itunes', search: searchItunes },
    { id: 'deezer', search: searchDeezer },
];

/**
 * A provider that cannot answer is not an error the caller can act on: the track
 * simply has no preview. Failures are logged once per provider and swallowed.
 */
export const resolvePreview = async (request: PreviewRequest): Promise<null | PreviewSource> => {
    const searchers = request.provider
        ? SEARCHERS.filter((searcher) => searcher.id === request.provider)
        : SEARCHERS;

    for (const searcher of searchers) {
        let candidates: Candidate[] = [];

        try {
            candidates = await searcher.search(request);
        } catch (error) {
            log.warn(`preview resolve failed for ${searcher.id}`, { error: String(error) });
            continue;
        }

        const best = selectBest(candidates, request);

        if (best) {
            return { provider: best.provider, url: best.url };
        }
    }

    return null;
};
